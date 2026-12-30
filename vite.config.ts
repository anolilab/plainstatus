import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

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
                  // `server.tsx` names the language's file in the page's head.
                  modulePreload: false,
                  outDir: "dist/page/assets",
                  rolldownOptions: {
                      input: "ui/client.tsx",
                      output: {
                          assetFileNames: (asset) => (asset.names[0]?.endsWith(".css") ? "page.css" : "[name][extname]"),
                          chunkFileNames: "[name].js",
                          entryFileNames: "page.js",
                      },
                  },
              },
        plugins: [preact(), tailwindcss()],
        ssr: { noExternal: true },
    };
});
