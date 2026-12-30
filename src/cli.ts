#!/usr/bin/env node
import { appendFile, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { readBrand } from "./brand.ts";
import type { Render } from "./build.ts";
import { buildSite, writeSite } from "./build.ts";
import type { PageConfig, ResolvedPage } from "./config.ts";
import { resolvePage } from "./config.ts";
import { readIssues } from "./github.ts";
import type { Given } from "./init.ts";
import { answersFrom, filesOf, findAddress, init } from "./init.ts";
import { preview, SCENES } from "./preview.ts";
import { isYes, NO_ADDRESS, setup } from "./setup.ts";
import { createTools } from "./terminal.ts";
import { update } from "./update.ts";
import { renovateHint } from "./updates.ts";
import { watch } from "./watch.ts";

const HELP = `plainstatus init [folder]    Writes everything a new status page needs into a new folder, and puts it online if you want.
plainstatus setup            Puts it online: the checker, the page and the App. It goes on where it stopped.
plainstatus update           Brings the package, the workflows and the issue forms up to date.
plainstatus preview          Shows the page on this computer, with made-up results. It needs nothing online.
plainstatus build            Reads the issues of the page's repository and writes the page.
plainstatus watch            Looks whether the checker still checks, and opens an issue when it does not.

  --config <file>   Default: status.config.ts
  --out <folder>    Where build writes. Default: site
  --port <number>   Where preview listens. Default: 4321

For init without questions:
  --name --site [--repository] [--url] [--author] [--time-zone] [--language de]
  [--updates dependabot | renovate | none]

build and watch use GITHUB_TOKEN.`;

const OPTIONS = {
    author: { type: "string" },
    config: { default: "status.config.ts", type: "string" },
    help: { short: "h", type: "boolean" },
    language: { type: "string" },
    name: { type: "string" },
    out: { default: "site", type: "string" },
    port: { default: "4321", type: "string" },
    repository: { type: "string" },
    site: { type: "string" },
    "time-zone": { type: "string" },
    updates: { type: "string" },
    url: { type: "string" },
} as const;

type Page = Required<Pick<ResolvedPage, "answer" | "posts">> & ResolvedPage;

const inPackage = (path: string): string => fileURLToPath(new URL(path, import.meta.url).href);

/** A module is read once, so `version` makes it another one after a change. */
const readConfig = async (file: string, version = ""): Promise<Required<Pick<ResolvedPage, "posts">> & ResolvedPage> => {
    const { default: config } = (await import(`${pathToFileURL(resolve(file)).href}${version}`)) as { default: PageConfig };
    const page = resolvePage(config);

    if (page.posts === undefined) {
        throw new Error(`${file} needs "posts" for the page`);
    }

    return { ...page, posts: page.posts };
};

const readPage = async (file: string): Promise<Page> => {
    const page = await readConfig(file);

    if (page.answer === undefined || page.answer.includes(NO_ADDRESS)) {
        throw new Error(`${file} does not say yet where the checker runs. "npm run setup" deploys it and writes its address`);
    }

    return { ...page, answer: page.answer };
};

const build = async (configFile: string, out: string): Promise<void> => {
    const page = await readPage(configFile);
    const assets = inPackage("page");
    const { render } = (await import(pathToFileURL(join(assets, "server.js")).href)) as { render: Render };
    const { files, mistakes } = buildSite(page, await readIssues(page.posts.repository, process.env["GITHUB_TOKEN"]), {
        brand: await readBrand(page.brand, dirname(configFile)),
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

const show = async (configFile: string, port: string): Promise<void> => {
    const { render } = (await import(pathToFileURL(inPackage("page/server.js")).href)) as { render: Render };
    const { address } = await preview({
        assets: inPackage("page/assets"),
        folder: dirname(configFile),
        port: Number(port),
        readPage: async () => {
            const { mtimeMs } = await stat(configFile);

            return await readConfig(configFile, `?${String(mtimeMs)}`);
        },
        render,
    });

    console.log(`The page with made-up results. Change ${configFile} or the brand's files, and load it again.\n`);

    for (const scene of SCENES) {
        console.log(`  ${address}/${scene}/`);
    }
};

const putOnline = async (folder: string, configFile: string): Promise<void> => {
    const files = await filesOf(inPackage("../template"));

    await setup(
        folder,
        files.map(({ target }) => target),
        async () => await readConfig(join(folder, configFile)),
        createTools(folder),
    );
};

const readVersion = async (): Promise<string> => {
    const { version } = JSON.parse(await readFile(inPackage("../package.json"), "utf8")) as { version: string };

    return version;
};

const start = async (into: string | undefined, given: Given, configFile: string): Promise<void> => {
    const version = await readVersion();
    const { ask, run: execute } = createTools(".");
    const { code, output } = await execute("gh", ["api", "user", "--jq", ".login"]);
    const answers = await answersFrom(given, code === 0 ? output : undefined, process.stdin.isTTY ? ask : undefined);
    const folder = into ?? basename(answers.repository);
    const { address, warning } = await findAddress(answers.site, fetch);
    const files = await init(inPackage("../template"), folder, `^${version}`, { ...answers, site: address });

    console.log(`\nWrote ${String(files.length)} files to ${resolve(folder)}. Issues and comments of ${answers.author} will be the posts.`);

    if (warning !== undefined) {
        console.log(`Look at the check in status.config.ts: ${warning}.`);
    }

    const isWanted =
        process.stdin.isTTY &&
        (await ask(
            "\nPut it online now? It takes a Cloudflare account, and the free plan is enough. Nothing goes to GitHub without another question. (yes/no)",
            "yes",
        ));

    if (isWanted && isYes(isWanted)) {
        await putOnline(folder, configFile);
    } else {
        console.log(`\nWhen you want it online: ${folder === "." ? "" : `cd ${folder} && `}npm install && npm run setup`);
    }

    if (answers.updates === "renovate") {
        console.log(`\n${renovateHint(answers.repository)}`);
    }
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
    const [command, folder] = positionals;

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
            await start(folder, values, values.config);
            break;
        }
        case "preview": {
            await show(values.config, values.port);
            break;
        }
        case "setup": {
            await putOnline(folder ?? ".", values.config);
            break;
        }
        case "update": {
            const into = folder ?? ".";

            await update(inPackage("../template"), into, await readVersion(), { given: values.updates, isAsking: process.stdin.isTTY }, createTools(into));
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
