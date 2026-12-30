/** Does what is left after `init`, up to a page that is online. Every step looks first whether it is done, so it can be run again at any time. */
import { access, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalize } from "node:path/posix";

import { readBrand } from "./brand.ts";
import type { ResolvedPage } from "./config.ts";
import { brandPaths } from "./config.ts";
import type { NewApp } from "./github-app.ts";
import { createApp } from "./github-app.ts";
import { installationOf } from "./posts.ts";
import type { RunOptions, Tools } from "./terminal.ts";

/** What stands in the configuration until the checker has an address. */
export const NO_ADDRESS = "your-subdomain";

const CHECKER = /(\bchecker:\s*)"[^"]*"/u;
const WORKERS = ".workers.dev";
const GITHUB_PAGES = ".github.io";
const CONFIG = "status.config.ts";
/** Files that npm, wrangler and this setup change by themselves. */
const CHANGED_HERE = ["package-lock.json", CONFIG, "wrangler.jsonc"];
const BRANCH = "main";
/** The page would be built before there is a place for it, so the setup starts it itself. */
const MESSAGE = "Set up the status page [skip ci]";
const REMOTE = /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/u;
const MINUTES_FOR_THE_BROWSER = 15;
const YES = /^y(?:es)?$/iu;

export const isYes = (answer: string): boolean => YES.test(answer);

type Page = Required<Pick<ResolvedPage, "posts">> & ResolvedPage;

const confirm = async ({ ask }: Tools, question: string): Promise<boolean> => isYes(await ask(`${question} (yes/no)`, "yes"));

/** Runs a command that must work. It says itself what is wrong. */
const must = async ({ again, run }: Tools, command: string, options: string[], more?: RunOptions): Promise<string> => {
    const { code, output } = await run(command, options, { isShown: true, ...more });

    if (code !== 0) {
        throw new Error(`"${command} ${options.slice(0, 2).join(" ")}" did not work. Repair what it says, then: ${again}`);
    }

    return output;
};

const isThere = async (file: string): Promise<boolean> => {
    try {
        await access(file);

        return true;
    } catch {
        return false;
    }
};

/** Wrangler signs in by itself when it has to. It writes the address into a file for programs. */
const deployChecker = async (folder: string, tools: Tools): Promise<void> => {
    const notes = await mkdtemp(join(tmpdir(), "plainstatus-"));

    try {
        const file = join(notes, "deploy.json");

        await must(tools, "wrangler", ["deploy"], { env: { WRANGLER_OUTPUT_FILE_PATH: file } });

        const lines = await readFile(file, "utf8");
        // One line of JSON for each thing it did. Among the targets are schedules as well, and the address stands there without "https://".
        const host = lines
            .split("\n")
            .filter(Boolean)
            .flatMap((line) => (JSON.parse(line) as { targets?: string[] }).targets ?? [])
            .map((target) => target.replace("https://", ""))
            .find((target) => target.endsWith(WORKERS));
        const config = await readFile(join(folder, CONFIG), "utf8");

        if (host === undefined || !CHECKER.test(config)) {
            tools.say(`Write the checker's address into ${CONFIG} yourself, as "checker".`);

            return;
        }

        const address = `https://${host}`;

        await writeFile(
            join(folder, CONFIG),
            config.replace(CHECKER, (_line, setting: string) => setting + JSON.stringify(address)),
        );
        tools.say(`The checker runs at ${address}`);
    } finally {
        await rm(notes, { recursive: true });
    }
};

/** The folder is a repository of its own, also when it lies inside of another one. */
const isOwnRepository = async (folder: string, { run }: Tools): Promise<boolean> => {
    const { code, output } = await run("git", ["rev-parse", "--show-toplevel"]);

    return code === 0 && (await realpath(output)) === (await realpath(folder));
};

const linesOf = async ({ run }: Tools, options: string[]): Promise<string[]> => {
    // A name like "lögo.svg" as it is, and not in quotes.
    const { output } = await run("git", ["-c", "core.quotePath=false", ...options]);

    return output.split("\n").filter(Boolean);
};

/**
 * Which files belong into the commit: those that `init` wrote and nobody saved yet, and those that a step here changed. Nothing else, as the
 * repository is public: a folder can hold a key, a `.env` or work of the owner.
 */
const filesToSave = async (own: string[], tools: Tools): Promise<string[]> => {
    const { code } = await tools.run("git", ["rev-parse", "--verify", "--quiet", "HEAD"]);

    if (code !== 0) {
        return own;
    }

    const [untracked, added, changed] = await Promise.all([
        linesOf(tools, ["ls-files", "--others", "--exclude-standard", "--", ...own]),
        linesOf(tools, ["diff", "HEAD", "--name-only", "--diff-filter=A", "--", ...own]),
        linesOf(tools, ["diff", "HEAD", "--name-only", "--diff-filter=M", "--", ...CHANGED_HERE]),
    ]);

    return [...new Set([...untracked, ...added, ...changed])];
};

const saveFiles = async (folder: string, written: string[], tools: Tools): Promise<void> => {
    if (!(await isOwnRepository(folder, tools))) {
        await must(tools, "git", ["init", "--quiet", "--initial-branch", BRANCH]);
    }

    const { output: branch } = await tools.run("git", ["branch", "--show-current"]);

    if (branch !== BRANCH) {
        throw new Error(`The page is built from the branch "${BRANCH}", and this folder is on "${branch}". Change to it, then: ${tools.again}`);
    }

    const candidates = [...new Set([...written, ...CHANGED_HERE])];
    const there = await Promise.all(candidates.map(async (file) => await isThere(join(folder, file))));
    const files = await filesToSave(
        candidates.filter((_file, index) => there[index]),
        tools,
    );

    if (files.length === 0) {
        return;
    }

    await must(tools, "git", ["add", "--", ...files]);
    await must(tools, "git", ["commit", "--quiet", "--message", MESSAGE, "--", ...files]);
};

/** Whether the person must agree first: always when something goes up that did not come from here. */
const needsConsent = async ({ run }: Tools): Promise<boolean> => {
    const { code, output } = await run("git", ["log", "--format=%s", `origin/${BRANCH}..HEAD`]);

    return code !== 0 || output.split("\n").some((subject) => subject !== "" && subject !== MESSAGE);
};

/** False when the person does not want it. */
const pushFiles = async ({ posts: { repository } }: Page, tools: Tools): Promise<boolean> => {
    const { code: isMissing } = await tools.run("gh", ["repo", "view", repository, "--json", "name"]);
    const remote = await tools.run("git", ["remote", "get-url", "origin"]);
    const hasRemote = remote.code === 0;

    // Whatever stands before the names, as people have hosts of their own for a second account. Not repeated, as it can hold a token.
    if (hasRemote && REMOTE.exec(remote.output)?.[1]?.toLowerCase() !== repository.toLowerCase()) {
        throw new Error(`This folder belongs to another repository than ${repository}, which ${CONFIG} names. Repair one of them, then: ${tools.again}`);
    }

    if (isMissing !== 0) {
        if (!(await confirm(tools, `Create the public repository ${repository} on GitHub, with the commits of this folder?`))) {
            return false;
        }

        await must(tools, "gh", ["repo", "create", repository, "--public", ...(hasRemote ? [] : ["--source", ".", "--remote", "origin", "--push"])]);

        if (!hasRemote) {
            return true;
        }
    } else if ((await needsConsent(tools)) && !(await confirm(tools, `Push the commits of this folder to ${repository}? Everyone can read them there.`))) {
        return false;
    }

    if (!hasRemote) {
        const { output: protocol } = await tools.run("gh", ["config", "get", "git_protocol", "--host", "github.com"]);

        await must(tools, "git", ["remote", "add", "origin", protocol === "ssh" ? `git@github.com:${repository}.git` : `https://github.com/${repository}.git`]);
    }

    await must(tools, "git", ["push", "--quiet", "--set-upstream", "origin", BRANCH]);

    return true;
};

const publishPage = async ({ posts: { repository }, url }: Page, tools: Tools): Promise<void> => {
    const path = `repos/${repository}/pages`;
    const { hostname } = new URL(url);
    const { code, output } = await tools.run("gh", ["api", path]);
    const pages = code === 0 ? (JSON.parse(output) as { build_type?: string; cname?: string | null }) : undefined;

    if (pages?.build_type !== "workflow") {
        await must(tools, "gh", ["api", "--silent", "--method", pages ? "PUT" : "POST", path, "--raw-field", "build_type=workflow"]);
    }

    if (!hostname.endsWith(GITHUB_PAGES) && pages?.cname !== hostname) {
        await must(tools, "gh", ["api", "--silent", "--method", "PUT", path, "--raw-field", `cname=${hostname}`]);
    }

    // GitHub needs a moment until it knows the workflows of a new repository.
    for (let tries = 5; tries > 0; tries--) {
        const started = await tools.run("gh", ["workflow", "run", "page.yml", "--repo", repository]);

        if (started.code === 0) {
            return;
        }

        await tools.wait(3000);
    }

    tools.say(`GitHub did not start the page. Start it yourself: https://github.com/${repository}/actions/workflows/page.yml`);
};

const hasApp = async ({ run }: Tools): Promise<boolean> => {
    const { code, output } = await run("wrangler", ["secret", "list", "--format", "json"]);
    const names = code === 0 ? (JSON.parse(output) as { name: string }[]).map(({ name }) => name) : [];

    return ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY"].every((name) => names.includes(name));
};

const addApp = async (page: Page, tools: Tools): Promise<void> => {
    const { repository } = page.posts;
    const [owner = ""] = repository.split("/", 1);

    if (await hasApp(tools)) {
        // The key cannot be read again, so nobody here can ask GitHub whether the App is installed.
        tools.say(`The App is there. This page must list it, or no post opens: https://github.com/${repository}/settings/installations`);

        return;
    }

    if (!(await confirm(tools, "Shall a post open by itself when something is down for ten minutes? It takes two clicks in your browser."))) {
        return;
    }

    const { output: type } = await tools.run("gh", ["api", `users/${owner}`, "--jq", ".type"]);
    const save = async ({ id, pem }: NewApp): Promise<void> => {
        await must(tools, "wrangler", ["secret", "bulk"], { input: JSON.stringify({ GITHUB_APP_ID: String(id), GITHUB_PRIVATE_KEY: pem }) });
    };

    tools.say(`Your browser opens. Create the App there, then install it: choose "Only select repositories" and ${repository}.`);

    const { id, pem, slug } = await createApp({ ...page, owner }, save, {
        fetch: tools.fetch,
        isOrganization: type === "Organization",
        open: async (address) => {
            tools.say(`If it does not open: ${address}`);
            await tools.open(address);
        },
        timeout: MINUTES_FOR_THE_BROWSER * 60_000,
    });

    for (let tries = MINUTES_FOR_THE_BROWSER * 12; tries > 0; tries--) {
        const [asked] = await Promise.allSettled([installationOf({ id: String(id), privateKey: pem, repository }, tools.fetch)]);

        // An error says nothing: GitHub was busy, or the network was away. The next one can know.
        if (asked.status === "fulfilled" && asked.value !== undefined) {
            tools.say("The App is installed. Posts open and close by themselves.");

            return;
        }

        await tools.wait(5000);
    }

    tools.say(`The App is there, but not installed on ${repository} yet: https://github.com/apps/${slug}/installations/new`);
};

/** `written` are the files that `init` writes. */
export const setup = async (folder: string, written: string[], readPage: () => Promise<Page>, tools: Tools): Promise<void> => {
    if (!(await isThere(join(folder, "node_modules/wrangler")))) {
        await must(tools, "npm", ["install"]);
    }

    const page = await readPage();
    const { repository } = page.posts;
    const { hostname } = new URL(page.url);
    const brandFiles = brandPaths(page.brand).map((path) => normalize(path));

    // Better now than in the first build on GitHub, which nobody watches.
    await readBrand(page.brand, folder);

    tools.say("\n1. The checker, on Cloudflare");
    await deployChecker(folder, tools);

    tools.say("\n2. The page, on GitHub");

    const { code } = await tools.run("gh", ["auth", "status"]);

    if (code !== 0) {
        tools.say(
            `This needs GitHub's command line: install it from https://cli.github.com, run "gh auth login", then: ${tools.again}\nOr do it by hand, as README.md says.`,
        );

        return;
    }

    await saveFiles(folder, [...written, ...brandFiles], tools);

    const saved = new Set(brandFiles.length > 0 ? await linesOf(tools, ["ls-files", "--", ...brandFiles]) : []);
    const missing = brandFiles.filter((file) => !saved.has(file));

    if (missing.length > 0) {
        throw new Error(`The page needs ${missing.join(" and ")}, and .gitignore keeps it out of the repository. Change one of them, then: ${tools.again}`);
    }

    if (!(await pushFiles(page, tools))) {
        tools.say(`Nothing was put on GitHub. To be asked again: ${tools.again}`);

        return;
    }

    await publishPage(page, tools);

    tools.say("\n3. Posts that open by themselves");

    try {
        await addApp(page, tools);
    } catch (error) {
        tools.say(`${error instanceof Error ? error.message : ""}\nThe page works without the App. To try this step again: ${tools.again}`);
    }

    tools.say(`\nDone. In a few minutes your page is at ${page.url}`);

    if (!hostname.endsWith(GITHUB_PAGES)) {
        const [owner = ""] = repository.split("/", 1);

        tools.say(`One thing is left, in your DNS: a CNAME from ${hostname} to ${owner.toLowerCase()}${GITHUB_PAGES}, without a proxy in front of it.`);
    }
};
