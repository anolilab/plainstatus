#!/usr/bin/env node
import { appendFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import type { Render } from "./build.ts";
import { buildSite } from "./build.ts";
import type { PageConfig } from "./config.ts";
import { readIssues } from "./github.ts";

const HELP = `plainstatus build [--config status.config.ts] [--out site]

Reads the issues of the page's repository and writes the page. GITHUB_TOKEN is used when it is set.`;

const build = async (configFile: string, out: string): Promise<void> => {
    const { default: page } = (await import(pathToFileURL(resolve(configFile)).href)) as { default: PageConfig };

    if (page.checker === undefined || page.repository === undefined) {
        throw new Error(`${configFile} needs "checker" and "repository" for the page`);
    }

    const assets = fileURLToPath(new URL("page", import.meta.url).href);
    const { render } = (await import(pathToFileURL(join(assets, "server.js")).href)) as { render: Render };
    const { files, mistakes } = buildSite({ ...page, checker: page.checker }, await readIssues(page.repository, process.env["GITHUB_TOKEN"]), {
        logo: page.logo === undefined ? undefined : await readFile(resolve(dirname(configFile), page.logo), "utf8"),
        now: Date.now(),
        render,
    });

    await mkdir(out, { recursive: true });
    await cp(join(assets, "assets"), join(out, "assets"), { recursive: true });
    await Promise.all(Object.entries(files).map(async ([name, content]) => await writeFile(join(out, name), content)));

    // The rest is published all the same. The workflow fails after that, so GitHub tells the author.
    for (const mistake of mistakes) {
        console.log(`::error::${mistake}`);
    }

    if (mistakes.length > 0 && process.env["GITHUB_OUTPUT"]) {
        await appendFile(process.env["GITHUB_OUTPUT"], "mistakes=true\n");
    }

    console.log(`Wrote ${out}`);
};

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { config: { default: "status.config.ts", type: "string" }, help: { short: "h", type: "boolean" }, out: { default: "site", type: "string" } },
});

if (values.help || positionals[0] !== "build") {
    console.log(HELP);
    process.exitCode = values.help ? 0 : 1;
} else {
    try {
        await build(values.config, values.out);
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
}
