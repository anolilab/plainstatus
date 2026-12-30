/** Every word the page and the automatic posts say. They stand in `messages/<language>.json`, and `pnpm texts` turns them into functions. */
// eslint-disable-next-line import/no-namespace -- each language is a module, so that the page can load one of them.
import * as languages from "./paraglide/languages.js";

export type Language = keyof typeof languages;

type Functions = typeof languages.en;

/** One function for each text. One without a `{place}` to fill in is called with nothing. */
export type Texts = {
    readonly [Key in keyof Functions]: object extends Parameters<Functions[Key]>[0]
        ? () => string
        : (places: Record<keyof Parameters<Functions[Key]>[0], number | string>) => string;
};

/** For the build and the checker. The page in the browser loads its own language only. */
export const TEXTS = languages as unknown as Record<Language, Texts>;
