import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";

import type { PageData, Post } from "../src/page.ts";
import type { PublicStatus } from "../src/rules.ts";
import { createClock } from "./clock.ts";
import { Prose } from "./prose.tsx";
import type { Answer } from "./say.ts";
import { freshen, say } from "./say.ts";
import { render } from "./server.tsx";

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

type State = PublicStatus["parts"][number]["state"];

const status = (...states: State[]): PublicStatus => {
    return {
        checkedAt: "2026-12-30T11:59:00Z",
        parts: data.parts.map(({ id, name }, index) => {
            return { days: [{ checked: 1, day: "2026-12-25", down: 0, slow: 0 }], id, name, since: "2026-12-30T11:10:00Z", state: states[index] ?? "works" };
        }),
    };
};
const sentence = (answer: Answer, posts: Post[] = []) => say({ ...data, posts }, answer, clock, NOW);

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
        ["it still asks", "asking", "Checking Example…", "unknown"],
    ])("when %s", (_name, answer, title, tone) => {
        expect(sentence(answer)).toMatchObject({ title, tone });
    });

    it("never says that all else works when that is not known", () => {
        expect(sentence(status("down")).detail).toBe("All else works.");
        expect(sentence(status("down", "slow")).detail).toBe("Slow: Files.");
        expect(sentence(status("down"), [post({ parts: ["files"] })]).detail).toBe("Written at 11:30. Down: Website.");
        expect(sentence(status("down", "slow"), [post()]).detail).toBe("Written at 11:30. Down: Website. Slow: Files.");
        expect(sentence(status("down", "unknown")).detail).toBe("No result for: Files.");
        expect(sentence(status("down", "unknown"), [post()]).detail).toBe("Written at 11:30.");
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

    it("names the group of a part", () => {
        const parts = data.parts.map((part) => (part.id === "files" ? { ...part, group: "Documents" } : part));

        expect(say({ ...data, parts }, status("works", "slow"), clock, NOW).title).toBe("Files (Documents): slow.");
    });

    it("tells the last problem, or since when there was none", () => {
        expect(sentence(status()).detail).toBe("No problem since we started to check on 25 December.");
        expect(sentence(status(), [post({ endsAt: "2026-12-30T11:18:00Z" })]).detail).toBe("Last problem: 30 December, 18\u{A0}minutes.");
    });
});

describe("an old answer", () => {
    it("is silence after ten minutes", () => {
        const answer = status();

        expect(freshen(answer, NOW + 9 * 60_000)).toBe(answer);
        expect(freshen(answer, NOW + 10 * 60_000)).toBe("silent");
        expect(freshen({ ...answer, checkedAt: null }, NOW)).toBe("silent");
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
        const html = render({ ...data, posts: [post({ title: "</script><script>alert(1)</script>" })] }, NOW);

        expect(html).toContain("We found it.");
        expect(html.match(/<script/gu)).toHaveLength(2);
        expect(html).toContain("plainstatus</a>");
        expect(render({ ...data, hasCredit: false }, NOW)).not.toContain("plainstatus</a>");
        expect(html).toContain("connect-src https://checker.example;");
    });
});
