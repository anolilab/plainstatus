import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";

import type { PageData, Post } from "../src/page.ts";
import type { Day, PublicState, PublicStatus } from "../src/rules.ts";
import { worstOf } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import { createClock } from "./clock.ts";
import { Prose } from "./prose.tsx";
import type { Answer } from "./say.ts";
import { freshen, isOutdated, say } from "./say.ts";
import { render } from "./server.tsx";

const OURS = /plainstatus|anolilab/u;
const MARKUP = /<(?:img|script|a) /u;
const NOW = Date.UTC(2026, 11, 30, 12);
const clock = createClock("en", "UTC", NOW);
const data: PageData = {
    answer: "https://checker.example/example.json",
    hasArchive: false,
    hasCredit: true,
    language: "en",
    name: "Example",
    parts: [
        { id: "site", name: "Website", problem: "The website does not open" },
        { id: "files", name: "Files" },
        { id: "search", name: "Search" },
    ],
    posts: [],
    timeZone: "UTC",
    url: "https://status.example/",
    view: "now",
};
const post = (over: Partial<Post> = {}): Post => {
    return {
        endsAt: null,
        kind: "problem",
        number: 1,
        parts: [],
        startsAt: "2026-12-30T11:00:00Z",
        title: "Slow",
        updates: [{ at: "2026-12-30T11:30:00Z", text: "We found it." }],
        ...over,
    };
};

const status = (...states: PublicState[]): PublicStatus => {
    return {
        checkedAt: "2026-12-30T11:59:00Z",
        parts: data.parts.map(({ id, name }, index) => {
            return { days: [{ checked: 1, day: "2026-12-25", down: 0, slow: 0 }], id, name, since: "2026-12-30T11:10:00Z", state: states[index] ?? "works" };
        }),
        state: worstOf(states),
        suppliers: [],
    };
};
/** One day of the first part, and the rest good. */
const withDay = (over: Partial<Day>): PublicStatus => {
    const { parts, ...rest } = status();

    return {
        ...rest,
        parts: parts.map((part, index) => (index === 0 ? { ...part, days: [{ checked: 1440, day: "2026-12-25", down: 0, slow: 0, ...over }] } : part)),
    };
};
const sentence = (answer: Answer, posts: Post[] = []) => say(answer, { clock, data: { ...data, posts }, language: "en", now: NOW, texts: TEXTS.en });

describe("the big sentence", () => {
    it.each<[string, Answer, string, string]>([
        ["all works", status(), "Example works.", "works"],
        ["one is down", status("down"), "The website does not open.", "down"],
        ["one is down without words of its own", status("works", "down"), "Files: not working.", "down"],
        ["one is down and one is slow", status("down", "slow"), "The website does not open.", "down"],
        ["one is slow", status("works", "slow"), "Files: slow.", "slow"],
        ["two are down", status("down", "down"), "Several parts of Example do not work.", "down"],
        ["all are down", status("down", "down", "down"), "Example does not work.", "down"],
        ["two are slow", status("slow", "slow"), "Several parts of Example are slow.", "slow"],
        ["one is unknown", status("unknown"), "We cannot check every part right now.", "unknown"],
        ["all are unknown", status("unknown", "unknown", "unknown"), "We cannot check Example right now.", "unknown"],
        ["nothing answers", "silent", "We cannot check Example right now.", "unknown"],
        ["the visitor is offline", "offline", "You seem to be offline.", "unknown"],
        ["it still asks", "asking", "Example…", "unknown"],
    ])("when %s", (_name, answer, title, tone) => {
        expect(sentence(answer)).toMatchObject({ title, tone });
    });

    it("never says that all else works when that is not known", () => {
        expect(sentence(status("down")).detail).toBe("All else works.");
        expect(sentence(status("down", "slow")).detail).toBe("Slow: Files.");
        expect(sentence(status("down"), [post({ parts: ["files"] })]).detail).toBe("Written at 11:30. Down: Website.");
        expect(sentence(status("down", "slow"), [post()]).detail).toBe("Written at 11:30. Down: Website. Slow: Files.");
        expect(sentence(status("down", "unknown")).detail).toBe("No result for: Files.");
        expect(sentence(status("down", "unknown"), [post()]).detail).toBe("Written at 11:30. No result for: Files.");
        expect(sentence(status("down", "slow", "unknown")).detail).toBe("Slow: Files. No result for: Search.");
        expect(sentence(status("down", "planned")).detail).toBe("Planned work: Files.");
        expect(sentence(status("planned"), [post()]).detail).toBe("Written at 11:30. Planned work: Website.");
    });

    it("is not taken over by a note, and a note is no last problem", () => {
        expect(sentence(status(), [post({ weight: "note" })])).toMatchObject({ title: "Example works.", tone: "works" });
        expect(sentence(status("down"), [post({ weight: "note" })])).toMatchObject({ title: "The website does not open.", tone: "down" });
        expect(sentence(status(), [post({ endsAt: "2026-12-30T11:30:00Z", weight: "note" })]).detail).toBe(
            "No problem since we started to check on 25 December.",
        );
    });

    it("is about the outage, also when a newer problem is open", () => {
        const outage = post({ number: 1, startsAt: "2026-12-30T01:00:00Z", title: "Nothing works", weight: "outage" });
        const newer = post({ number: 2, startsAt: "2026-12-30T02:00:00Z" });

        expect(sentence(status(), [newer, outage])).toMatchObject({ title: "Nothing works.", tone: "down" });
        expect(sentence(status(), [newer, { ...outage, endsAt: "2026-12-30T03:00:00Z" }])).toMatchObject({ title: "Slow.", tone: "slow" });
    });

    it("believes the author that it is an outage, also when the checks see nothing", () => {
        expect(sentence(status(), [post({ weight: "outage" })])).toMatchObject({
            detail: "Written at 11:30. Our checks find no problem right now.",
            tone: "down",
        });
        expect(sentence("silent", [post({ weight: "outage" })]).tone).toBe("down");
    });

    it("speaks of no outage when it was put online just now", () => {
        const { parts, ...rest } = status("unknown", "unknown", "unknown");
        const begun = {
            ...rest,
            parts: parts.map((part) => {
                return { ...part, days: [] };
            }),
        };

        for (const answer of [begun, { ...begun, checkedAt: null }]) {
            const fresh = freshen(answer, NOW);

            expect(sentence(fresh)).toEqual({
                detail: "This is normal in the first quarter of an hour.",
                title: "We have no result for Example yet.",
                tone: "unknown",
            });
        }

        // One that counted minutes before has stopped, and that is no beginning.
        expect(freshen({ ...rest, checkedAt: null, parts }, NOW)).toBe("silent");
        // Planned work is known before the first check.
        expect(
            freshen(
                {
                    ...begun,
                    parts: begun.parts.map((part) => {
                        return { ...part, state: "planned" as const };
                    }),
                },
                NOW,
            ),
        ).not.toBe("new");
        // Nor is it one when a single part is new.
        expect(freshen({ ...begun, parts: [...parts.slice(0, 1), ...begun.parts.slice(1)] }, NOW)).not.toBe("new");
    });

    it("does not count a part as working that the checker does not know yet", () => {
        const { parts, ...rest } = status();
        const answer = { ...rest, parts: parts.slice(0, 2) };

        expect(sentence(answer)).toMatchObject({ detail: "No result for: Search.", title: "We cannot check every part right now." });
        expect(sentence({ ...rest, parts: status("down").parts.slice(0, 2) }).detail).toBe("No result for: Search.");
    });

    it("lets a person's words lead, and adds what the checks find", () => {
        expect(sentence(status("slow"), [post()])).toMatchObject({ detail: "Written at 11:30. All else works.", text: "We found it.", title: "Slow." });
        expect(sentence(status(), [post()]).detail).toBe("Written at 11:30. Our checks find no problem right now.");
        expect(sentence("silent", [post()]).detail).toBe("Written at 11:30. We cannot check Example right now.");
    });

    it("names planned work while it lasts, but an outage comes first", () => {
        const work = post({ endsAt: "2026-12-30T13:00:00Z", kind: "planned", title: "Move" });

        expect(sentence(status("planned"), [work])).toMatchObject({ detail: "Until 13:00.", title: "Planned work: Move." });
        expect(sentence(status("planned", "down"), [work]).title).toBe("Files: not working.");
        expect(sentence(status(), [post({ ...work, startsAt: "2026-12-30T12:30:00Z" })]).title).toBe("Example works.");
    });

    it("knows of work that comes round again, on a page that was built weeks ago", () => {
        const repeats = { every: "week" as const, from: "2026-12-09T11:00:00.000Z", zone: "UTC" };
        const work = post({ endsAt: "2026-12-09T13:00:00.000Z", kind: "planned", repeats, startsAt: repeats.from, title: "Move" });

        expect(sentence(status("planned"), [work])).toMatchObject({ detail: "Until 13:00.", title: "Planned work: Move." });

        const html = render({ builtAt: NOW, data: { ...data, posts: [work] } });

        expect(html).toContain("30 December");
        expect(html).toContain("Every week");
    });

    it("names work that only the checker knows of yet", () => {
        expect(sentence(status("planned"))).toMatchObject({ title: "Planned work: Website.", tone: "planned" });
    });

    it("names the group of a part", () => {
        const parts = data.parts.map((part) => (part.id === "files" ? { ...part, group: "Documents" } : part));

        expect(say(status("works", "slow"), { clock, data: { ...data, parts }, language: "en", now: NOW, texts: TEXTS.en }).title).toBe(
            "Files (Documents): slow.",
        );
    });

    it("tells the last problem, or since when there was none", () => {
        expect(sentence(status()).detail).toBe("No problem since we started to check on 25 December.");
        expect(sentence(status(), [post({ endsAt: "2026-12-30T11:18:00Z" })]).detail).toBe("Last problem: 30 December, 18\u{A0}minutes.");
    });

    it("knows of a problem that was too short for a post", () => {
        const old = post({ endsAt: "2026-12-20T11:18:00Z", startsAt: "2026-12-20T11:00:00Z" });

        expect(sentence(withDay({ down: 4 })).detail).toBe("Last problem: 25 December, 4\u{A0}minutes.");
        expect(sentence(withDay({ slow: 4 }), [old]).detail).toBe("Last problem: 25 December, 4\u{A0}minutes.");
        expect(sentence(withDay({ day: "2026-12-20", down: 18 }), [old]).detail).toBe("Last problem: 20 December, 18\u{A0}minutes.");
    });

    it("does not call the oldest day it keeps the first one it checked", () => {
        expect(sentence(withDay({ day: "2026-10-02" })).detail).toBe("No problem in the last 90 days.");
        expect(say(status(), { clock, data: { ...data, hasArchive: true }, language: "en", now: NOW, texts: TEXTS.en }).detail).toBe(
            "No problem in the last 90 days.",
        );
    });
});

describe("the visitor's clock", () => {
    it("calls a day of the checker by its name everywhere", () => {
        for (const zone of ["Pacific/Auckland", "Pacific/Honolulu", "UTC"]) {
            expect(createClock("en", zone, NOW).date("2026-12-30")).toBe("30 December");
        }

        expect(createClock("en", "UTC", NOW).date("2025-12-30")).toBe("30 December 2025");
    });

    it("names the zone as it is called at that time", () => {
        const berlin = createClock("en", "Europe/Berlin", NOW);

        expect([berlin.zone("2026-12-30T12:00:00Z"), berlin.zone("2027-04-03T04:00:00Z")]).toEqual(["CET", "CEST"]);
    });
});

describe("an old answer", () => {
    it("is silence after ten minutes", () => {
        const answer = status();

        expect(freshen(answer, NOW + 9 * 60_000)).toBe(answer);
        expect(freshen(answer, NOW + 10 * 60_000)).toBe("silent");
        expect(freshen({ ...answer, checkedAt: null }, NOW)).toBe("silent");
    });

    it("that was good when it came says nothing about the checker", () => {
        const later = NOW + 20 * 60_000;

        expect(isOutdated(status(), NOW, later)).toBe(true);
        expect(isOutdated(status(), NOW, NOW + 60_000)).toBe(false);
        // The checker had not checked for long when it said so.
        expect(isOutdated({ ...status(), checkedAt: "2026-12-30T11:00:00Z" }, NOW, later)).toBe(false);
        expect(isOutdated("offline", NOW, later)).toBe(false);
    });
});

describe("the text of a post", () => {
    const html = (text: string): string => renderToString(<Prose text={text} />);

    it("formats links, bold and code", () => {
        expect(html("See [this](https://a.example/x) and https://b.example/y.")).toBe(
            '<p>See <a href="https://a.example/x">this</a> and <a href="https://b.example/y">https://b.example/y</a>.</p>',
        );
        expect(html("**now**\n\nthen\nlast")).toBe('<p><strong class="font-semibold">now</strong></p><p>then<br/>last</p>');
    });

    it.each(["<img src=x onerror=alert(1)>", "[click](javascript:alert(1))", "<script>alert(1)</script>"])("leaves %s a text", (text) => {
        expect(html(text)).not.toMatch(MARKUP);
        expect(html(text)).not.toContain("<script>");
    });
});

describe("the built page", () => {
    it("holds the posts before any script runs, and no way out of its data", () => {
        const html = render({ builtAt: NOW, data: { ...data, posts: [post({ title: "</script><script>alert(1)</script>" })] } });

        expect(html).toContain("We found it.");
        expect(html.match(/<script/gu)).toHaveLength(2);
        expect(html).toContain("plainstatus</a>");
        expect(render({ builtAt: NOW, data: { ...data, hasCredit: false } }).toLowerCase()).not.toMatch(OURS);
        expect(html).toContain("connect-src 'self' https://checker.example;");
    });

    it("shows a logo with styles of its own as a picture, as the page allows none", () => {
        const withLogo = (logo: string): string => render({ builtAt: NOW, data: { ...data, logo } });

        expect(withLogo("<svg><style>.a{fill:red}</style></svg>")).toContain('<img alt class="h-4 flex-none w-auto" src="data:image/svg+xml,%3Csvg');
        expect(withLogo('<svg><path fill="currentColor"/></svg>')).toContain('<svg><path fill="currentColor"/></svg></span>');
    });

    it("says that work was called off, and not how long it took", () => {
        const work = post({ endsAt: "2026-12-30T10:00:00Z", kind: "planned", startsAt: "2027-01-03T06:00:00Z", title: "Move" });

        expect(render({ builtAt: NOW, data: { ...data, posts: [work] } })).toContain("3 January 2027</time>, called off");
    });
});
