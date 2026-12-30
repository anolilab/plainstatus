/** What every piece of the page needs to know: whose page it is, in which words, and what time it is. */
import { createContext } from "preact";
import { useContext } from "preact/hooks";

import type { PageData } from "../src/page.ts";
import type { PublicState } from "../src/rules.ts";
import type { Language, Texts } from "../src/texts.ts";
import type { Clock } from "./clock.ts";

export interface Scene {
    /** Changes the language. Not there while the page is built, and before its script runs. */
    choose?: (language: Language) => void;
    clock: Clock;
    data: PageData;
    /** The one the visitor sees. What the owner wrote stays in `data.language`. */
    language: Language;
    now: number;
    texts: Texts;
}

export const Show = createContext<Scene | undefined>(undefined);

export const useShow = (): Scene => {
    const scene = useContext(Show);

    if (!scene) {
        throw new Error("This belongs inside of a page");
    }

    return scene;
};

/** For what the owner wrote: a screen reader must read it as what it is, also when the page around it is in another language. */
export const useOwnLanguage = (): string | undefined => {
    const { data, language } = useShow();

    return language === data.language ? undefined : data.language;
};

export const stateWord = (texts: Texts, state: PublicState): string => texts[`state_${state}`]();
