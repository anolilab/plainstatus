/** Brings what `init` once wrote up to date. The page and the checker come with the package, but the workflows and the issue forms were copied. */
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { filesOf } from "./init.ts";
import type { Tools } from "./terminal.ts";
import { chooseUpdates, renovateHint, UPDATES_FILES } from "./updates.ts";

const PACKAGE = "@anolilab/plainstatus";
const OURS = [join(".github", "workflows"), join(".github", "ISSUE_TEMPLATE")];

/** Where the two look for their settings, as someone may have written them without us. */
const UPDATES_PLACES = [
    ...Object.values(UPDATES_FILES),
    join(".github", "dependabot.yaml"),
    join(".github", "renovate.json"),
    join(".github", "renovate.json5"),
    ".renovaterc",
    ".renovaterc.json",
    "renovate.json5",
];

/** What a person names and dates as they like. */
const FREE = new Set(["compatibility_date", "main", "name", "observability"]);

const ACTION = /(?<=uses: "?)([^\s"@]+)@([\da-f]{40})("?) # v([\d.]+)/gu;
const NODE = /(?<=node-version: "?)[\d.]+/gu;
const FIRST_DIGIT = /^\D*/u;
const COMMENT = /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu;
const LAST_COMMA = /("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/gu;
const EXPORT = /^export \{([^}]*)\} from .*$/gmu;

const isNewer = (one: string, other: string): boolean => one.localeCompare(other, "en", { numeric: true }) > 0;

const readIfThere = async (file: string): Promise<string | undefined> => {
    try {
        return await readFile(file, "utf8");
    } catch {
        return undefined;
    }
};

const isThere = async (file: string): Promise<boolean> => {
    try {
        await access(file);

        return true;
    } catch {
        return false;
    }
};

/** Dependabot and Renovate raise the versions in a workflow as well, so whichever is newer stays: theirs or ours. */
export const mergeWorkflow = (ours: string, theirs: string): string => {
    const actions = new Map(Array.from(theirs.matchAll(ACTION), ([, name = "", hash = "", , version = ""]) => [name, { hash, version }]));
    const [node = "0"] = theirs.match(NODE) ?? [];
    const merged = ours
        .replaceAll(ACTION, (own, name: string, _hash: string, quote: string, version: string) => {
            const their = actions.get(name);

            return their && isNewer(their.version, version) ? `${name}@${their.hash}${quote} # v${their.version}` : own;
        })
        .replaceAll(NODE, (own) => (isNewer(node, own) ? node : own));

    return theirs.includes("\r\n") ? merged.replaceAll("\n", "\r\n") : merged;
};

/** What `needed` has and `own` does not. More is always fine, and so is another order. */
const lacks = (needed: unknown, own: unknown, path = ""): string[] => {
    if (Array.isArray(needed)) {
        const there: unknown[] = Array.isArray(own) ? own : [];

        return needed.filter((entry) => there.every((other) => lacks(entry, other).length > 0)).map((entry) => `${path}: ${JSON.stringify(entry)}`);
    }

    if (typeof needed === "object" && needed !== null) {
        const there = (typeof own === "object" && own !== null ? own : {}) as Record<string, unknown>;

        return Object.entries(needed).flatMap(([key, value]) => lacks(value, there[key], path === "" ? key : `${path}.${key}`));
    }

    return needed === own ? [] : [`${path}: ${JSON.stringify(needed)}`];
};

const parseJsonc = (text: string): Record<string, unknown> =>
    JSON.parse(text.replaceAll(COMMENT, "$1").replaceAll(LAST_COMMA, "$1")) as Record<string, unknown>;

/** What the settings of the Worker need and do not have. They are the owner's, so they are only told. */
export const missingSettings = (ours: string, theirs: string): string[] => {
    const needed = Object.fromEntries(Object.entries(parseJsonc(ours)).filter(([key]) => !FREE.has(key)));

    return lacks(needed, parseJsonc(theirs));
};

/** What `worker.ts` must hand to Cloudflare and does not. */
export const missingExports = (ours: string, theirs: string): string[] =>
    Array.from(ours.matchAll(EXPORT), ([line, names = ""]) => {
        return { line, names: names.split(",") };
    })
        .filter(({ names }) => names.some((name) => !new RegExp(String.raw`\b${name.trim()}\b`, "u").test(theirs)))
        .map(({ line }) => line);

const adviceFor = async (template: string, folder: string): Promise<string[]> => {
    const read = async (file: string): Promise<[string, string | undefined]> => [
        await readFile(join(template, file), "utf8"),
        await readIfThere(join(folder, file)),
    ];
    const [[ourWorker, worker], [ourSettings, settings]] = await Promise.all([read("worker.ts"), read("wrangler.jsonc")]);
    const advice = missingExports(ourWorker, worker ?? "").map((line) => `worker.ts needs this line: ${line}`);

    try {
        advice.push(...missingSettings(ourSettings, settings ?? "{}").map((line) => `wrangler.jsonc needs ${line}`));
    } catch {
        advice.push(`wrangler.jsonc cannot be read. Compare it yourself: https://github.com/anolilab/plainstatus/blob/main/template/wrangler.jsonc`);
    }

    return advice;
};

/** Git keeps what was there before, so nothing is lost. What is not saved yet would be. */
const checkSaved = async (files: string[], { run }: Tools): Promise<void> => {
    const { code, output } = await run("git", ["-c", "core.quotePath=false", "status", "--porcelain", "--", ...files]);

    if (code !== 0) {
        throw new Error("This folder is not in Git yet, and only Git can show you what changes and take it back. Run git init and commit, then try again");
    }

    if (output !== "") {
        throw new Error(`Commit or undo your own changes first, so that none gets lost:\n${output}`);
    }
};

/** Someone who took a file away does not want it again. */
const wasRemoved = async (file: string, { run }: Tools): Promise<boolean> => {
    const { output } = await run("git", ["log", "-1", "--format=%h", "--diff-filter=D", "--", file]);

    return output !== "";
};

const raisePackage = async (folder: string, version: string, tools: Tools): Promise<boolean> => {
    const { dependencies = {} } = JSON.parse((await readIfThere(join(folder, "package.json"))) ?? "{}") as { dependencies?: Record<string, string> };
    const range = dependencies[PACKAGE];

    if (range === undefined) {
        throw new Error(`This is no folder of a status page: its package.json does not name ${PACKAGE}`);
    }

    const before = range.replace(FIRST_DIGIT, "");

    if (isNewer(before, version)) {
        throw new Error(`This folder has ${before} already, and this is ${version}. Take the newest: npx ${PACKAGE}@latest update`);
    }

    if (before === version) {
        return false;
    }

    const { code } = await tools.run("npm", ["install", `${PACKAGE}@^${version}`], { isShown: true });

    if (code !== 0) {
        throw new Error("npm could not install the new version, so nothing else was changed");
    }

    return true;
};

const writeFiles = async (template: string, folder: string, tools: Tools): Promise<string[]> => {
    const files = await filesOf(template);
    const copied = files.filter(({ target }) => OURS.includes(dirname(target)));
    const written: string[] = [];

    for (const { source, target } of copied) {
        const place = join(folder, target);
        const [ours, theirs] = await Promise.all([readFile(source, "utf8"), readIfThere(place)]);

        if (theirs === undefined && (await wasRemoved(target, tools))) {
            continue;
        }

        const content = theirs === undefined ? ours : mergeWorkflow(ours, theirs);

        if (content !== theirs) {
            await mkdir(dirname(place), { recursive: true });
            await writeFile(place, content);
            written.push(target);
        }
    }

    return written;
};

/** `isAsking` is false where nobody can answer: then only `given` says who tells about new versions. */
export const update = async (
    template: string,
    folder: string,
    version: string,
    { given, isAsking }: { given: string | undefined; isAsking: boolean },
    tools: Tools,
): Promise<void> => {
    await checkSaved(["package.json", "package-lock.json", ...OURS], tools);

    const isRaised = await raisePackage(folder, version, tools);
    const written = await writeFiles(template, folder, tools);
    const places = await Promise.all(UPDATES_PLACES.map(async (file) => await isThere(join(folder, file))));

    if (!places.includes(true) && (given !== undefined || isAsking)) {
        const updates = await chooseUpdates(given, tools.ask);

        if (updates !== "none") {
            const file = UPDATES_FILES[updates];

            await mkdir(dirname(join(folder, file)), { recursive: true });
            await writeFile(join(folder, file), await readFile(join(template, file)));
            written.push(file);
        }

        if (updates === "renovate") {
            tools.say(renovateHint("this repository"));
        }
    }

    const advice = await adviceFor(template, folder);

    if (!isRaised && written.length === 0 && advice.length === 0) {
        tools.say(`All is up to date, at ${version}.`);

        return;
    }

    if (isRaised) {
        tools.say(`The package is at ${version} now.`);
    }

    for (const file of written) {
        tools.say(`Wrote ${file}`);
    }

    for (const line of advice) {
        tools.say(`By hand: ${line}`);
    }

    tools.say(
        '\n"git status" and "git diff" show what is new. "git restore <file>" takes a change back. Then commit and push, and GitHub builds the page. "npm run deploy" takes it to the checker, unless GitHub deploys that for you.',
    );
};
