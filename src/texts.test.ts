import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { durationIn } from "./locale.ts";
import { TEXTS } from "./texts.ts";

/** `{name}`, or the `days` in `{days, plural, one {# day} other {# days}}`. What stands in the inner brackets is text. */
const PLACE = /\{(\w+)(?:\}|, plural,)/gu;
const FOLDER = join(import.meta.dirname, "../messages");
const messagesOf = (language: string): Record<string, string> => JSON.parse(readFileSync(join(FOLDER, `${language}.json`), "utf8")) as Record<string, string>;
const english = messagesOf("en");

const placesIn = (messages: Record<string, string>): Record<string, Set<string | undefined>> =>
    Object.fromEntries(Object.entries(messages).map(([key, text]) => [key, new Set(Array.from(text.matchAll(PLACE), ([, name]) => name))]));

describe.each(Object.keys(TEXTS))("the texts in %s", (language) => {
    const messages = messagesOf(language);

    it("are all there, and none is left over", () => {
        expect(new Set(Object.keys(messages))).toEqual(new Set(Object.keys(english)));
        expect(Object.values(messages)).not.toContain("");
    });

    it("fill in what the English ones do", () => {
        expect(placesIn(messages)).toEqual(placesIn(english));
    });

    it("belong to a language that knows its numbers and dates", () => {
        expect(Intl.DateTimeFormat.supportedLocalesOf(language)).toEqual([language]);
        expect(durationIn(language, 1500)).not.toBe("");
    });
});

it("no heading of an issue form is taken for another one", () => {
    const headings = Object.values(TEXTS).flatMap((texts) =>
        (["ends", "parts", "starts", "text", "weight"] as const).map((field) => {
            return { field, name: texts[`form_${field}`]().toLowerCase() };
        }),
    );

    for (const { field, name } of headings) {
        expect(new Set(headings.filter((other) => name.startsWith(other.name)).map((other) => other.field))).toEqual(new Set([field]));
    }
});

it("every file is a language of the page", () => {
    const files = readdirSync(FOLDER).filter((name) => name.endsWith(".json"));

    expect(new Set(files.map((name) => name.replace(".json", "")))).toEqual(new Set(Object.keys(TEXTS)));
});

it("counts in words that fit the number", () => {
    expect([1, 30].map((days) => TEXTS.en.days_ago({ days }))).toEqual(["1 day ago", "30 days ago"]);
    expect([1, 30].map((days) => TEXTS.de.days_ago({ days }))).toEqual(["Vor 1 Tag", "Vor 30 Tagen"]);
    expect([1, 3, 30].map((days) => TEXTS.pl.days_ago({ days }))).toEqual(["1 dzień temu", "3 dni temu", "30 dni temu"]);
    expect(TEXTS.en.bar_label({ days: 1, part: "Files" })).toBe("Files: no problem on the 1 day that was checked");
});
