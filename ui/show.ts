/** What every piece of the page needs to know: whose page it is, in which words, and what time it is. */
import { createContext } from "preact";
import { useContext } from "preact/hooks";

import type { PageData } from "../src/page.ts";
import type { PublicState } from "../src/rules.ts";
import type { Texts } from "../src/texts.ts";
import type { Clock } from "./clock.ts";

export interface Scene {
    clock: Clock;
    data: PageData;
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

export const stateWord = (texts: Texts, state: PublicState): string => texts[`state_${state}`]();
