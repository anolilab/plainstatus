/** What every piece of the page needs to know: whose page it is, in which words, and what time it is. */
import { createContext } from "preact";
import { useContext } from "preact/hooks";

import type { PageData } from "../src/page.ts";
import type { Texts } from "../src/texts.ts";
import { TEXTS } from "../src/texts.ts";
import type { Clock } from "./clock.ts";

export interface Scene {
    clock: Clock;
    data: PageData;
    now: number;
}

export const Show = createContext<Scene | undefined>(undefined);

export const useShow = (): Scene & { texts: Texts } => {
    const scene = useContext(Show);

    if (!scene) {
        throw new Error("This belongs inside of a page");
    }

    return { ...scene, texts: TEXTS[scene.data.language] };
};
