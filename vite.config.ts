import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const ASSETS = "dist/page/assets";
/** Of the scripts, which are built first. Not the package's version: that is written after the build of a release. */
const versionOf = (folder: string): string => {
    const hash = createHash("sha256");
    const scripts = existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".js")) : [];

    const sorted = scripts.toSorted((a, b) => a.localeCompare(b));

    for (const file of sorted) {
        hash.update(readFileSync(join(folder, file)));
    }

    return hash.digest("hex").slice(0, 8);
};
/** A file for each language: the page's head names the one it needs. */
const languages = Object.fromEntries(
    readdirSync("messages").map((file) => {
        const language = file.replace(".json", "");

        return [language, `src/paraglide/messages/${language}.js`];
    }),
);

/** Twice: `vite build` for the browser, `vite build --ssr` for the renderer the command line uses. */
export default defineConfig(({ isSsrBuild }) => {
    return {
        base: "./",
        build: isSsrBuild
            ? { emptyOutDir: false, outDir: "dist/page", rolldownOptions: { input: "ui/server.tsx", output: { entryFileNames: "server.js" } } }
            : {
                  // No hash in the names: a page a browser kept must still find its style after an update.
                  assetsInlineLimit: 0,
                  cssCodeSplit: false,
                  modulePreload: false,
                  outDir: ASSETS,
                  rolldownOptions: {
                      input: { page: "ui/client.tsx", ...languages },
                      output: {
                          assetFileNames: (asset) => (asset.names[0]?.endsWith(".css") ? "page.css" : "[name][extname]"),
                          chunkFileNames: "[name].js",
                          entryFileNames: "[name].js",
                      },
                      // What a language exports is used by the page, which loads it by its address.
                      preserveEntrySignatures: "strict",
                  },
              },
        define: { "import.meta.env.VERSION": JSON.stringify(isSsrBuild ? versionOf(ASSETS) : "") },
        // JSX is Preact's. The plugin for it brings a whole prerenderer along, which `server.tsx` makes needless.
        oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
        plugins: [tailwindcss()],
        ssr: { noExternal: true },
    };
});
