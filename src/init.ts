/** Writes everything a new status page needs. */
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { USER_AGENT } from "./checks.ts";
import { definePage, http } from "./config.ts";
import type { Tools } from "./terminal.ts";
import type { Language } from "./texts.ts";
import type { Updates } from "./updates.ts";
import { chooseUpdates, UPDATES_FILES } from "./updates.ts";

export interface Answers {
    author: string;
    language: Language;
    name: string;
    repository: string;
    /** The address of the product: the first check. */
    site: string;
    timeZone: string;
    updates: Updates;
    url: string;
}

/** The answers that were given on the command line. */
export type Given = Partial<Record<"author" | "language" | "name" | "repository" | "site" | "time-zone" | "updates" | "url", string>>;

const TIMEOUT_MS = 10_000;
const NOT_IN_AN_ID = /[^a-z0-9]/u;
const BEFORE_A_LETTER = /^[^a-z]+/u;
const ACCENTS = /\p{M}/gu;
const IGNORE_FILE = /^gitignore$/u;
const SCHEME = /^https?:\/\//iu;
const PLACE = /\{\{(\w+)\}\}/gu;

/** Makes "muller-co" of "Müller & Co". */
export const idFrom = (name: string): string => {
    const words = name.normalize("NFKD").replaceAll(ACCENTS, "").toLowerCase().split(NOT_IN_AN_ID).filter(Boolean);

    return words.join("-").replace(BEFORE_A_LETTER, "") || "status";
};

const withScheme = (address: string): string => (SCHEME.test(address) ? address : `https://${address}`);

/**
 * Asks for what cannot be known: the name and the address of the product. For the rest Enter is enough, when `login` says who is signed in to
 * GitHub on this computer. `ask` is missing where nobody can answer.
 */
export const answersFrom = async (given: Given, login: string | undefined, ask?: Tools["ask"]): Promise<Answers> => {
    const missing: string[] = [];
    const get = async (key: keyof Given, question: string, fallback?: string): Promise<string> => {
        const value = given[key] ?? (ask ? await ask(question, fallback) : fallback);

        if (value === undefined) {
            missing.push(`--${key}`);
        }

        return value ?? "";
    };

    const name = await get("name", "What is your product called?");
    const site = await get("site", "Its address?");
    const home = await get(
        "repository",
        "Which GitHub repository will the page live in? It is public, and can be a new one.",
        login === undefined ? undefined : `${login}/${idFrom(name)}-status`,
    );
    const [owner = "", folder = ""] = home.split("/", 2);
    const url = await get(
        "url",
        "Which address will the page have? One of your own, such as status.example.com, or Enter.",
        home === "" ? undefined : `https://${owner.toLowerCase()}.github.io/${folder}/`,
    );
    const author = given.author ?? login ?? (await get("author", "Which GitHub account writes the posts?", owner || undefined));

    if (missing.length > 0) {
        throw new Error(`Say these too: ${missing.join(", ")}`);
    }

    const updates = await chooseUpdates(given.updates, ask);

    return {
        author,
        language: (given.language ?? "en") as Language,
        name,
        repository: home,
        site: withScheme(site),
        timeZone: given["time-zone"] ?? new Intl.DateTimeFormat().resolvedOptions().timeZone,
        updates,
        url: withScheme(url),
    };
};

// The form to make the App, filled in. An App that is not public can only be installed where it belongs, so an organization has a form of its own.
const appLink = (name: string, url: string, organization?: string): string => {
    const query = new URLSearchParams({
        description: "Opens and closes the posts of a status page.",
        issues: "write",
        name: `${name} Status`,
        public: "false",
        url,
        webhook_active: "false",
    });

    return `https://github.com/${organization === undefined ? "" : `organizations/${organization}/`}settings/apps/new?${query.toString()}`;
};

const exists = async (file: string): Promise<boolean> => {
    try {
        await access(file);

        return true;
    } catch {
        return false;
    }
};

/**
 * The address the checks should ask. They follow no redirect, and most sites send `example.com` on to `www.example.com` or to a language: so it is
 * followed once, here.
 */
export const findAddress = async (
    site: string,
    send: (url: string, init: RequestInit) => Promise<Response>,
): Promise<{ address: string; warning?: string }> => {
    try {
        const response = await send(site, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });

        await response.body?.cancel();

        const address = response.redirected ? response.url : site;

        return response.status === 200 ? { address } : { address, warning: `${address} answers ${String(response.status)}, and only 200 counts as working` };
    } catch {
        return { address: site, warning: `${site} does not answer right now` };
    }
};

/** Inside of quotes in TypeScript and JSON alike. */
const quoted = (text: string): string => JSON.stringify(text).slice(1, -1);

/** Every file of the template, and what it is called in the new folder. */
export const filesOf = async (template: string): Promise<{ source: string; target: string }[]> => {
    const entries = await readdir(template, { recursive: true, withFileTypes: true });

    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => {
            const source = join(entry.parentPath, entry.name);

            // npm leaves a file called .gitignore out of a package.
            return { source, target: relative(template, source).replace(IGNORE_FILE, ".gitignore") };
        });
};

/** Returns the files it wrote. It changes nothing when one of them is there already. */
export const init = async (template: string, folder: string, version: string, answers: Answers): Promise<string[]> => {
    const id = idFrom(answers.name);
    const [owner = ""] = answers.repository.split("/", 1);

    // The same check as later, so nobody begins with a mistake.
    definePage({
        id,
        language: answers.language,
        name: answers.name,
        parts: [{ check: http(answers.site), id: "site", name: "Website" }],
        posts: { authors: [answers.author], repository: answers.repository },
        timeZone: answers.timeZone,
        url: answers.url,
    });

    const values: Record<string, string> = {
        ...answers,
        appLink: appLink(answers.name, answers.url),
        id,
        organizationAppLink: appLink(answers.name, answers.url, owner),
        owner,
        version,
    };
    const unwanted = new Set(Object.entries(UPDATES_FILES).flatMap(([updates, file]) => (updates === answers.updates ? [] : [file])));
    const all = await filesOf(template);
    const files = all.filter(({ target }) => !unwanted.has(target));
    const taken = await Promise.all(files.map(async ({ target }) => ((await exists(join(folder, target))) ? target : undefined)));
    const there = taken.filter((target) => target !== undefined);

    if (there.length > 0) {
        throw new Error(`Nothing was written, as these files are there already: ${there.join(", ")}`);
    }

    for (const { source, target } of files) {
        const content = await readFile(source, "utf8");
        const isProse = target.endsWith(".md");

        await mkdir(dirname(join(folder, target)), { recursive: true });
        // What GitHub reads as `${{ … }}` is no place of ours: ours hold one word without spaces.
        await writeFile(
            join(folder, target),
            content.replaceAll(PLACE, (place, key: string) => {
                const value = values[key];

                if (value === undefined) {
                    return place;
                }

                return isProse ? value : quoted(value);
            }),
        );
    }

    return files.map(({ target }) => target).toSorted((a, b) => a.localeCompare(b));
};
