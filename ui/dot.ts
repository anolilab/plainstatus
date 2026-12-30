import type { PublicState } from "../src/rules.ts";

const COLOURS: Record<PublicState, string> = { down: "#dc2626", planned: "#71717a", slow: "#ea8a00", unknown: "#71717a", works: "#059669" };

/** The sign in the browser's tab: a dot in the colour of the state. The tab's title says the same in words. */
export const dotFor = (tone: PublicState): string =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="${COLOURS[tone]}"/></svg>`)}`;
