#!/usr/bin/env node
import { appendFile, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import type { Render } from "./build.ts";
import { buildSite, writeSite } from "./build.ts";
import type { PageConfig, ResolvedPage } from "./config.ts";
import { resolvePage } from "./config.ts";
import { readIssues } from "./github.ts";
import type { Answers } from "./init.ts";
import { findAddress, init } from "./init.ts";
import { watch } from "./watch.ts";

const HELP = `plainstatus init [folder]    Writes everything a new status page needs. It asks what it must know.
plainstatus build            Reads the issues of the page's repository and writes the page.
plainstatus watch            Looks whether the checker still checks, and opens an issue when it does not.

  --config <file>   Default: status.config.ts
  --out <folder>    Where build writes. Default: site

For init without questions:
  --name --url --site --repository --author [--time-zone] [--language en|de]

build and watch use GITHUB_TOKEN.`;

const OPTIONS = {
    author: { type: "string" },
    config: { default: "status.config.ts", type: "string" },
    help: { short: "h", type: "boolean" },
    language: { default: "en", type: "string" },
    name: { type: "string" },
    out: { default: "site", type: "string" },
    repository: { type: "string" },
    site: { type: "string" },
    "time-zone": { type: "string" },
    url: { type: "string" },
} as const;

const QUESTIONS = [
    ["name", "What is your product called?", "Example"],
    ["site", "Its address?", "https://example.com"],
    ["url", "Where will the status page be?", "https://status.example.com"],
    ["repository", "Which public GitHub repository will it live in?", "example/status"],
    ["author", "Which GitHub account writes the posts?", "octocat"],
] as const;

type Page = Required<Pick<ResolvedPage, "answer" | "posts">> & ResolvedPage;

const inPackage = (path: string): string => fileURLToPath(new URL(path, import.meta.url).href);

const readPage = async (file: string): Promise<Page> => {
    const { default: config } = (await import(pathToFileURL(resolve(file)).href)) as { default: PageConfig };
    const page = resolvePage(config);

    if (page.answer === undefined || page.posts === undefined) {
        throw new Error(`${file} needs "checker" and "posts" for the page`);
    }

    if (page.answer.includes("your-subdomain")) {
        throw new Error(`Write the checker's address into ${file} first. "npm run deploy" says it in its last line`);
    }

    return { ...page, answer: page.answer, posts: page.posts };
};

const build = async (configFile: string, out: string): Promise<void> => {
    const page = await readPage(configFile);
    const assets = inPackage("page");
    const { render } = (await import(pathToFileURL(join(assets, "server.js")).href)) as { render: Render };
    const { files, mistakes } = buildSite(page, await readIssues(page.posts.repository, process.env["GITHUB_TOKEN"]), {
        logo: page.logo === undefined ? undefined : await readFile(resolve(dirname(configFile), page.logo), "utf8"),
        now: Date.now(),
        render,
    });

    await writeSite(out, join(assets, "assets"), files);

    // The rest is published all the same. The workflow fails after that, so GitHub tells the author.
    for (const mistake of mistakes) {
        console.log(`::error::${mistake}`);
    }

    if (mistakes.length > 0 && process.env["GITHUB_OUTPUT"]) {
        await appendFile(process.env["GITHUB_OUTPUT"], "mistakes=true\n");
    }

    console.log(`Wrote ${out}`);
};

type Values = ReturnType<typeof parseArgs<{ allowPositionals: true; options: typeof OPTIONS }>>["values"];

const askAll = async (given: Values): Promise<Answers> => {
    const answers: Record<string, string> = {};
    const missing = QUESTIONS.filter(([key]) => given[key] === undefined);

    if (missing.length > 0 && !process.stdin.isTTY) {
        throw new Error(`Say these too: ${missing.map(([key]) => `--${key}`).join(", ")}`);
    }

    const terminal = missing.length > 0 ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;

    try {
        for (const [key, question, example] of missing) {
            let answer = "";

            while (terminal && answer === "") {
                const typed = await terminal.question(`${question} (${example}) `);

                answer = typed.trim();
            }

            answers[key] = answer;
        }
    } finally {
        terminal?.close();
    }

    return {
        ...(Object.fromEntries(QUESTIONS.map(([key]) => [key, given[key] ?? answers[key] ?? ""])) as Pick<Answers, (typeof QUESTIONS)[number][0]>),
        language: given.language as Answers["language"],
        timeZone: given["time-zone"] ?? new Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
};

const start = async (folder: string, given: Values): Promise<void> => {
    const { version } = JSON.parse(await readFile(inPackage("../package.json"), "utf8")) as { version: string };
    const answers = await askAll(given);
    const { address, warning } = await findAddress(answers.site, fetch);
    const files = await init(inPackage("../template"), folder, `^${version}`, { ...answers, site: address });

    if (warning !== undefined) {
        console.log(`\nLook at the check in status.config.ts: ${warning}\n`);
    }

    console.log(`Wrote ${String(files.length)} files to ${resolve(folder)}\n\nREADME.md says what to do next. It begins with: npm install`);
};

const guard = async (configFile: string): Promise<void> => {
    const token = process.env["GITHUB_TOKEN"];

    if (!token) {
        throw new Error("watch needs GITHUB_TOKEN, to open an issue");
    }

    console.log(
        await watch(await readPage(configFile), token, {
            fetch: async (url, options) => await fetch(url, options),
            now: Date.now,
            wait: async (ms) => {
                await new Promise((_resolve) => {
                    setTimeout(_resolve, ms);
                });
            },
        }),
    );
};

const run = async (): Promise<void> => {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: OPTIONS });
    const [command, folder = "."] = positionals;

    if (values.help) {
        console.log(HELP);

        return;
    }

    switch (command) {
        case "build": {
            await build(values.config, values.out);
            break;
        }
        case "init": {
            await start(folder, values);
            break;
        }
        case "watch": {
            await guard(values.config);
            break;
        }
        default: {
            throw new Error(HELP);
        }
    }
};

try {
    await run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
