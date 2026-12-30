/** Turns `messages/*.json` into functions, in `src/paraglide`: `pnpm texts`. `pnpm install`, `pnpm build` and `pnpm test` do it themselves. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { compile } from "@inlang/paraglide-js";

const root = join(import.meta.dirname, "..");
const project = join(root, "project.inlang");
const outdir = join(root, "src/paraglide");
const { locales } = JSON.parse(await readFile(join(project, "settings.json"), "utf8")) as { locales: string[] };

// No `.gitignore` of its own: npm would leave the folder out of the package.
await compile({
    emitGitIgnore: false,
    emitPrettierIgnore: false,
    emitReadme: false,
    emitTsDeclarations: true,
    outdir,
    outputStructure: "locale-modules",
    project,
});

// What chooses a language at run time. A page has one, and nobody needs a second way to ask for it.
await Promise.all(
    ["messages.js", "messages.d.ts", "messages/_index.js", "messages/_index.d.ts", "runtime.js", "server.js", "server.d.ts"].map(
        async (name) => await rm(join(outdir, name)),
    ),
);

// All of them by name, so that a new language is one file in `messages` and one word in the settings.
const languages = locales.map((locale) => `export * as ${JSON.stringify(locale)} from "./messages/${locale}.js";\n`).join("");

await Promise.all(["languages.js", "languages.d.ts"].map(async (name) => await writeFile(join(outdir, name), languages)));
