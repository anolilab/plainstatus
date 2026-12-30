import { readdirSync, readFileSync } from "node:fs";

import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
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
                  outDir: "dist/page/assets",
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
        define: { "import.meta.env.VERSION": JSON.stringify(version) },
        plugins: [preact(), tailwindcss()],
        ssr: { noExternal: true },
    };
});
