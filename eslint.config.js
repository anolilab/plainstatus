import { createConfig } from "@anolilab/eslint-config";

/** @type {import("@anolilab/eslint-config").PromiseFlatConfigComposer} */
export default createConfig(
    {
        ignores: [
            "./eslint.config.js",
            "./.eslint.cache.json",
            "./dist/**",
            "./template/**",
            "./src/paraglide/**",
            "./CHANGELOG.md",
            "./.example/**",
            "./.wrangler/**",
        ],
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
        rules: {
            // The return types that matter are written; the compiler finds the others.
            "@typescript-eslint/explicit-module-boundary-types": "off",
            // A Worker's bindings are the user's own: their names and kinds are not known here. `custom<{ … }>` lets the user say them.
            "@typescript-eslint/no-restricted-types": "off",
            "func-style": "off",
            // The page is bundled: nothing it imports is installed by a user.
            "import/no-extraneous-dependencies": "off",
            "import/no-named-as-default": "off",
            // What stands before a declaration is a JSDoc comment here, also in one line: editors show it.
            "unicorn/single-line-block-comment-style": "off",
            // New in version 32 of the config, and not decided yet. None of them finds a mistake.
            "unicorn/consistent-boolean-name": "off",
            "unicorn/no-magic-escape-sequences": "off",
            "unicorn/no-unnecessary-array-flat-map": "off",
            "unicorn/no-unnecessary-parameters": "off",
            "unicorn/prefer-continue": "off",
            "unicorn/prefer-default-parameters": "off",
            "unicorn/prefer-early-return": "off",
            "unicorn/prefer-options-parameter": "off",
            // Markup and URLs read well nested.
            "unicorn/max-nested-calls": "off",
            // An export stands beside what it belongs to, and always has a name.
            "import/exports-last": "off",
            "import/prefer-default-export": "off",
            // Knows Node only, and most of this runs in workerd or a browser.
            "n/no-unsupported-features/node-builtins": "off",
            // Its fix deletes the first line of the command.
            "n/hashbang": "off",
            // Tries, pages and questions come one after the other.
            "no-await-in-loop": "off",
            // Asks for `window.`, which another rule forbids.
            "no-restricted-globals": "off",
            "no-plusplus": "off",
            // JSON has null, and GitHub answers it.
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
    {
        files: ["messages/*.json"],
        // French has a space before a colon, which must not break the line.
        rules: { "no-irregular-whitespace": "off" },
    },
);
