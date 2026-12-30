import type { PublicState } from "../src/rules.ts";

const COLOURS: Record<PublicState, string> = { down: "#dc2626", planned: "#71717a", slow: "#ea8a00", unknown: "#71717a", works: "#059669" };

const asAddress = (content: string): string =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${content}</svg>`)}`;

/**
 * The sign in the browser's tab: a dot in the colour of the state. A brand's own icon stays as it is while all works, and else has the dot on it. The
 * tab's title says the same in words.
 */
export const signFor = (tone: PublicState, icon?: string): string => {
    if (icon === undefined) {
        return asAddress(`<circle cx="8" cy="8" r="6" fill="${COLOURS[tone]}"/>`);
    }

    return tone === "works"
        ? icon
        : asAddress(`<image href="${icon}" width="16" height="16"/><circle cx="11.5" cy="11.5" r="4" fill="${COLOURS[tone]}" stroke="#fff"/>`);
};
