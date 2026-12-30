import { createConfig } from "@anolilab/eslint-config";

/** @type {import("@anolilab/eslint-config").PromiseFlatConfigComposer} */
export default createConfig(
    {
        ignores: ["./eslint.config.js", "./.eslint.cache.json", "./dist/**", "./template/**", "./.example/**", "./.wrangler/**"],
        css: false,
        playwright: false,
        pnpm: false,
        tailwindcss: false,
        vitest: false,
        typescript: {
            isTypeAware: false,
            tsconfigPath: "./tsconfig.json",
            ignoresTypeAware: ["*.json", "*.md"],
        },
    },
    {
        files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
        // The rules of the other Workers; the reasons are in `backend/eslint.config.js`.
        rules: {
            "@typescript-eslint/explicit-module-boundary-types": "off",
            // A Worker's bindings are the user's own: their names and kinds are not known here.
            "@typescript-eslint/no-restricted-types": "off",
            "func-style": "off",
            // The page is bundled: nothing it imports is installed by a user.
            "import/no-extraneous-dependencies": "off",
            "import/no-named-as-default": "off",
            "unicorn/max-nested-calls": "off",
            "import/exports-last": "off",
            "import/prefer-default-export": "off",
            "n/no-unsupported-features/node-builtins": "off",
            // Its fix deletes the first line of the command.
            "n/hashbang": "off",
            "no-await-in-loop": "off",
            // Asks for `window.`, which another rule forbids.
            "no-restricted-globals": "off",
            "no-plusplus": "off",
            "unicorn/no-null": "off",
            "unicorn/name-replacements": [
                "error",
                {
                    checkDefaultAndNamespaceImports: false,
                    checkShorthandImports: false,
                    checkShorthandProperties: false,
                    replacements: { args: false, db: false, env: false, params: false },
                },
            ],
            "@typescript-eslint/no-use-before-define": ["error", { classes: true, enums: true, functions: false, typedefs: false, variables: false }],
        },
    },
    {
        files: ["src/**/*.test.ts", "ui/**/*.test.{ts,tsx}"],
        rules: {
            "import/no-extraneous-dependencies": "off",
            "unicorn/no-await-expression-member": "off",
        },
    },
);
