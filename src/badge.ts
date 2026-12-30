/** How the whole page is, as a small picture for a README or a website. */
import type { ResolvedPage } from "./config.ts";
import { escapeMarkup as escape } from "./escape.ts";
import type { PublicState } from "./rules.ts";
import { TEXTS } from "./texts.ts";

const COLOURS: Record<PublicState, string> = { down: "#c10013", planned: "#5c5d61", slow: "#a34a00", unknown: "#5c5d61", works: "#047857" };

const PADDING = 7;
const NARROW = /[\s.fijlrtíł]/u;
const WIDE = /[A-ZmwÉ]/u;

const letterOf = (letter: string): number => {
    if (NARROW.test(letter)) {
        return 4;
    }

    return WIDE.test(letter) ? 8.4 : 6.7;
};

/** Nobody can measure letters here. This is close to the font, and the text is told to be exactly as wide. */
const widthOf = (text: string): number => Math.round([...text].reduce((width, letter) => width + letterOf(letter), 0));

export const badgeOf = ({ language }: Pick<ResolvedPage, "language">, state: PublicState): string => {
    const texts = TEXTS[language];
    const [label, word] = [texts.status(), texts[`state_${state}`]()];
    const left = widthOf(label) + 2 * PADDING;
    const width = left + widthOf(word) + 2 * PADDING;
    const line = (text: string, x: number): string => `<text x="${String(x)}" y="14" textLength="${String(widthOf(text))}">${escape(text)}</text>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="20" role="img" aria-label="${escape(`${label}: ${word}`)}">
<title>${escape(`${label}: ${word}`)}</title>
<clipPath id="r"><rect width="${String(width)}" height="20" rx="4"/></clipPath>
<g clip-path="url(#r)"><rect width="${String(width)}" height="20" fill="#2b2d31"/><rect x="${String(left)}" width="${String(width - left)}" height="20" fill="${COLOURS[state]}"/></g>
<g fill="#fff" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11">${line(label, PADDING)}${line(word, left + PADDING)}</g>
</svg>
`;
};
