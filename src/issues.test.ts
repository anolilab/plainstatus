import { describe, expect, it } from "vitest";

import { buildSite } from "./build.ts";
import { http, resolvePage } from "./config.ts";
import { feedOf } from "./feed.ts";
import type { CommentAnswer, IssueAnswer } from "./github.ts";
import { readIssues } from "./github.ts";
import { plannedFrom, postsFrom, readTime } from "./issues.ts";

const page = resolvePage({
    checker: "https://checker.example",
    id: "example",
    name: "Example",
    parts: [
        { check: http("https://example.com"), id: "site", name: "Website" },
        { check: http("https://example.com"), group: "Documents", id: "files", name: "Reading files" },
        { check: http("https://example.com"), id: "media", name: "Pictures, PDF and tables" },
    ],
    posts: { authors: ["Owner"], repository: "example/status" },
    timeZone: "Europe/Berlin",
    url: "https://status.example.com",
});
const owner = { login: "owner", type: "User" };
const issue = (over: Partial<IssueAnswer> = {}): IssueAnswer => {
    return { body: "It is slow.", closed_at: null, created_at: "2026-12-30T10:00:00Z", number: 1, state: "open", title: "Slow", user: owner, ...over };
};
const comment = (over: Partial<CommentAnswer> = {}): CommentAnswer => {
    return {
        body: "We found it.",
        created_at: "2026-12-30T10:20:00Z",
        issue_url: "https://api.github.com/repos/example/status/issues/1",
        user: owner,
        ...over,
    };
};
const planned = (starts: string, ends: string, over: Partial<IssueAnswer> = {}, parts = "Reading files"): IssueAnswer =>
    issue({ body: `### Starts\n\n${starts}\n\n### Ends\n\n${ends}\n\n### Parts\n\n${parts}\n\n### What happens\n\nNo files.`, title: "Move", ...over });
const app = { login: "app[bot]", type: "Bot" };
const only = (entry: IssueAnswer, comments: CommentAnswer[] = []) => postsFrom(page, [entry], comments).posts[0];
const NOW = Date.UTC(2026, 11, 30, 12);

describe("who is published", () => {
    it("takes an author's issue with the author's comments, newest first", () => {
        expect(only(issue(), [comment()])?.updates.map(({ text }) => text)).toEqual(["We found it.", "It is slow."]);
    });

    it.each([
        ["a stranger's issue", issue({ user: { login: "stranger", type: "User" } })],
        ["another bot's issue", issue({ user: { login: "helper[bot]", type: "Bot" } })],
        ["a stranger's issue that imitates the checker", issue({ body: "<!-- plainstatus:1798588800000 site -->", user: { login: "stranger", type: "User" } })],
        ["a pull request", issue({ pull_request: {} })],
        ["a post that was taken back", issue({ closed_at: "2026-12-30T10:05:00Z", state_reason: "not_planned" })],
    ])("leaves out %s", (_name, entry) => {
        expect(postsFrom(page, [entry], [])).toEqual({ mistakes: [], posts: [] });
    });

    it("leaves out a stranger's comment, and one on another issue", () => {
        const comments = [
            comment({ user: { login: "stranger", type: "User" } }),
            comment({ issue_url: "https://api.github.com/repos/example/status/issues/11" }),
        ];

        expect(only(issue(), comments)?.updates).toHaveLength(1);
    });
});

describe("a post", () => {
    it("of the checker knows when it began, when it ended and about what", () => {
        const body = "Our checks failed.\n\n<!-- plainstatus:1798588800000 files,site -->\n\nIt works again.\n\n<!-- plainstatus-end:1798589880000 -->";

        expect(only(issue({ body, closed_at: "2026-12-30T00:21:00Z", user: { login: "app[bot]", type: "Bot" } }))).toMatchObject({
            endsAt: "2026-12-30T00:18:00.000Z",
            kind: "problem",
            parts: ["site", "files"],
            startsAt: "2026-12-30T00:00:00.000Z",
            updates: [{ text: "Our checks failed.\n\n\n\nIt works again." }],
        });
    });

    it("of the checker stays on the page when the owner rewrites all of it", () => {
        expect(only(issue({ body: "We found it.", labels: [{ name: "plainstatus" }], user: app }))).toMatchObject({
            endsAt: null,
            parts: [],
            startsAt: "2026-12-30T10:00:00.000Z",
        });
    });

    it("of the checker is open again when somebody opens its issue again", () => {
        const body = "<!-- plainstatus:1798588800000 files -->\n\n<!-- plainstatus-end:1798589880000 -->";

        expect(only(issue({ body, user: app }))?.endsAt).toBeNull();
    });

    it("of a person takes nothing from a copied marker", () => {
        expect(only(issue({ body: "<!-- plainstatus:1798588800000 files -->\n\nIt is slow." }))).toMatchObject({
            parts: [],
            startsAt: "2026-12-30T10:00:00.000Z",
        });
    });

    it("about planned work has the times on the page's clocks", () => {
        expect(only(planned("2027-01-03 06:00", "2027-01-03 07:30"))).toMatchObject({
            endsAt: "2027-01-03T06:30:00.000Z",
            kind: "planned",
            parts: ["files"],
            startsAt: "2027-01-03T05:00:00.000Z",
            updates: [{ text: "No files." }],
        });
    });

    const repeating = (every: string, ends = "2027-01-03 07:00", over: Partial<IssueAnswer> = {}, starts = "2027-01-03 06:00"): IssueAnswer =>
        issue({ body: `### Starts\n\n${starts}\n\n### Ends\n\n${ends}\n\n### Repeats\n\n${every}\n\n### What happens\n\nNo files.`, title: "Move", ...over });

    it("about work that comes round again says how often, on the page's clocks", () => {
        expect(only(repeating("Every week"))).toMatchObject({
            repeats: { every: "week", from: "2027-01-03T05:00:00.000Z", zone: "Europe/Berlin" },
            startsAt: "2027-01-03T05:00:00.000Z",
        });
        expect(only(repeating("Jede Woche"))?.repeats?.every).toBe("week");
        expect(only(repeating("Never"))?.repeats).toBeUndefined();
        expect(only(repeating("None"))?.repeats).toBeUndefined();
    });

    it("about repeating work that was closed is the last time it ran, or called off", () => {
        expect(only(repeating("Every week", "2027-01-03 07:00", { closed_at: "2027-01-12T00:00:00Z" }))).toMatchObject({
            endsAt: "2027-01-10T06:00:00.000Z",
            startsAt: "2027-01-10T05:00:00.000Z",
        });
        expect(only(repeating("Every week", "2027-01-03 07:00", { closed_at: "2027-01-10T05:30:00Z" }))).toMatchObject({
            endsAt: "2027-01-10T05:30:00.000Z",
            startsAt: "2027-01-10T05:00:00.000Z",
        });
        expect(only(repeating("Every week", "2027-01-03 07:00", { closed_at: "2027-01-01T00:00:00Z" }))).toMatchObject({
            endsAt: "2027-01-01T00:00:00.000Z",
            startsAt: "2027-01-03T05:00:00.000Z",
        });
    });

    it.each([
        ["a word nobody knows", repeating("fortnightly"), '"fortnightly" is neither never, every day, every week nor every month'],
        ["no end", repeating("Every week", "_No response_"), "it repeats, so write when it ends"],
        ["a length up to the next time", repeating("Every day", "2027-01-04 06:00"), "it lasts until it comes round again"],
        [
            "a day that not every month has",
            repeating("Every month", "2027-01-30 07:00", {}, "2027-01-30 06:00"),
            "not every month has its day, so start it on day 1 to 28",
        ],
    ])("about repeating work with %s is left out and named", (_name, entry, mistake) => {
        expect(postsFrom(page, [entry], [])).toEqual({ mistakes: [`#1 "Move" is not on the page: ${mistake}.`], posts: [] });
    });

    it("names a group for all its parts", () => {
        expect(only(issue({ body: "### Parts\n\ndocuments" }))?.parts).toEqual(["files"]);
    });

    it("finds a name that holds a comma, alone and in a list", () => {
        expect(only(issue({ body: "### Parts\n\nPictures, PDF and tables" }))?.parts).toEqual(["media"]);
        expect(only(issue({ body: "### Parts\n\n- [x] Pictures, PDF and tables\n- [x] Website\n- [ ] Reading files" }))?.parts).toEqual(["site", "media"]);
    });

    it("about a problem appears although a part in it is misspelt, and says so", () => {
        const { mistakes, posts } = postsFrom(page, [issue({ body: "### Parts\n\nWebiste, Reading files" })], []);

        expect(posts).toMatchObject([{ parts: ["files"] }]);
        expect(mistakes).toEqual(['#1 "Slow" is on the page, but no part is called "Webiste".']);
    });

    it("about planned work without an end lasts until it is closed", () => {
        expect(only(planned("2026-12-30 11:00", "_No response_"))?.endsAt).toBeNull();
        expect(only(planned("2026-12-30 11:00", "_No response_", { closed_at: "2026-12-30T11:00:00Z" }))?.endsAt).toBe("2026-12-30T11:00:00.000Z");
        expect(only(planned("2026-12-30 11:00", "2026-12-30 14:00", { closed_at: "2026-12-30T11:00:00Z" }))?.endsAt).toBe("2026-12-30T11:00:00.000Z");
        expect(only(planned("2026-12-30 11:00", "2026-12-30 14:00", { closed_at: "2026-12-31T11:00:00Z" }))?.endsAt).toBe("2026-12-30T13:00:00.000Z");
    });

    // Without any part it would silence all of them.
    it.each([
        ["a time nobody can read", planned("tomorrow", ""), "write its times like 2027-01-03 06:00"],
        ["an end before its start", planned("2027-01-03 06:00", "2027-01-02 07:00"), "it ends before it starts"],
        ["a misspelt part", planned("2027-01-03 06:00", "2027-01-03 07:00", {}, "Webiste"), 'no part is called "Webiste"'],
    ])("about planned work with %s is left out and named, and the others appear", (_name, entry, mistake) => {
        const { mistakes, posts } = postsFrom(page, [entry, issue({ number: 2 })], []);

        expect(mistakes).toEqual([`#1 "Move" is not on the page: ${mistake}.`]);
        expect(posts.map(({ number }) => number)).toEqual([2]);
    });
});

describe("times", () => {
    it.each([
        ["2027-07-03 06:00", "2027-07-03T04:00:00.000Z"],
        // The clocks go forward at 02:00 and back at 03:00.
        ["2027-03-28 03:30", "2027-03-28T01:30:00.000Z"],
        ["2027-10-31 04:00", "2027-10-31T03:00:00.000Z"],
        ["2027-01-03T06:00:00+01:00", "2027-01-03T05:00:00.000Z"],
        ["2027-02-30 06:00", undefined],
        ["2027-13-03 06:00", undefined],
        ["2027-00-05 06:00", undefined],
        ["2027-13-01T06:00Z", undefined],
        ["2027-01-03T25:00Z", undefined],
        ["2027-01-03T06:00+25:00", undefined],
        ["2027-02-30T06:00Z", undefined],
        ["2027-01-03 25:00", undefined],
        ["", undefined],
    ])("reads %s", (text, time) => {
        expect(readTime(text, "Europe/Berlin")).toBe(time);
    });
});

describe("what the checker is told", () => {
    it("is only the work that runs or is still to come", () => {
        const { posts } = postsFrom(
            page,
            [
                planned("2026-12-30 08:00", "2026-12-30 09:00"),
                planned("2027-01-03 06:00", "2027-01-03 07:00", { number: 2 }),
                // Called off before it began.
                planned("2027-01-04 06:00", "2027-01-04 07:00", { closed_at: "2026-12-30T10:00:00Z", number: 3 }),
                issue({ number: 4 }),
            ],
            [],
        );

        expect(plannedFrom(posts, NOW)).toEqual([
            { endsAt: "2027-01-03T06:00:00.000Z", number: 2, parts: ["files"], startsAt: "2027-01-03T05:00:00.000Z", title: "Move" },
        ]);
    });
});

describe("the feed", () => {
    it("escapes what a post says, says when it is, and leaves the future out of its dates", () => {
        const { posts } = postsFrom(
            page,
            [issue({ body: "a < b & c", title: "<script>" }), planned("2027-01-03 06:00", "2027-01-03 07:00", { number: 2 })],
            [],
        );
        const feed = feedOf(page, posts, NOW);

        expect(feed).toContain("<title>&lt;script&gt;</title>");
        expect(feed).toContain("a &lt; b &amp; c");
        expect(feed).toContain("<id>https://status.example.com/archive.html#post-1</id>");
        expect(feed).toContain("3 January 2027 at 06:00 CET to 3 January 2027 at 07:00 CET.\n\nNo files.");
        expect(feed).toContain("30 December 2026 at 11:00 CET, still open.");
        expect(feed).not.toContain("<updated>2027");
    });

    it("tells that a problem is over, and that work was called off", () => {
        const closed = { closed_at: "2026-12-30T10:18:00Z" };
        const { posts } = postsFrom(page, [issue(closed), planned("2027-01-03 06:00", "2027-01-03 07:00", { ...closed, number: 2 })], []);

        expect(feedOf(page, posts, NOW)).toContain("30 December 2026 at 11:00 CET, 18\u{A0}minutes.");
        expect(feedOf(page, posts, NOW)).toContain("3 January 2027 at 06:00 CET, called off.");
    });
});

const HIDDEN = /secret.job/iu;

describe("a heading", () => {
    it.each(["Final update", "Findings", "Partial recovery", "Beginning", "Endpoints", "What happens next"])("of the author's own is text: %s", (heading) => {
        const body = `It is slow.\n\n### ${heading}\n\nAll letters are out.`;
        const { mistakes, posts } = postsFrom(page, [issue({ body })], []);

        expect(mistakes).toEqual([]);
        expect(posts).toMatchObject([{ kind: "problem", parts: [], updates: [{ text: body }] }]);
    });

    it.each([
        ["Starts (Berlin time)", "Ends:"],
        ["Début :", "Fin\u{A0}:"],
        ["Starts - Berlin time", "Ends – in the morning"],
    ])("of a form may end in a remark: %s, %s", (starts, ends) => {
        const body = `### ${starts}\n\n2027-01-03 06:00\n\n### ${ends}\n\n2027-01-03 07:00`;

        expect(only(issue({ body }))).toMatchObject({ endsAt: "2027-01-03T06:00:00.000Z", kind: "planned", startsAt: "2027-01-03T05:00:00.000Z" });
    });
});

describe("how bad it is", () => {
    const withWord = (word: string, over: Partial<IssueAnswer> = {}) => issue({ body: `### What happens\n\nIt is slow.\n\n### How bad\n\n${word}`, ...over });

    it.each([
        ["Note", "note"],
        ["Outage", "outage"],
        ["ausfall", "outage"],
        ["Problem", undefined],
        ["_No response_", undefined],
    ])("%s", (word, weight) => {
        const { mistakes, posts } = postsFrom(page, [withWord(word)], []);

        expect(mistakes).toEqual([]);
        expect(posts[0]?.weight).toBe(weight);
        expect(posts[0]?.updates.map(({ text }) => text)).toEqual(["It is slow."]);
    });

    it("is a problem when nobody knows the word, and the author is told", () => {
        const { mistakes, posts } = postsFrom(page, [withWord("Terrible\n\n### Parts\n\nMars")], []);

        expect(posts).toMatchObject([{ kind: "problem" }]);
        expect(posts[0]).not.toHaveProperty("weight");
        expect(mistakes).toEqual(['#1 "Slow" is on the page, but no part is called "Mars", and "Terrible" is neither a note, a problem nor an outage.']);
    });

    it("stands in the feed", () => {
        const { posts } = postsFrom(page, [withWord("Outage")], []);

        expect(feedOf(page, posts, NOW)).toContain("Outage: 30 December 2026 at 11:00 CET, still open.");
    });
});

it("the built page does not name a hidden part, whatever a post says", () => {
    const [first, ...others] = page.parts;
    const withHidden = { ...page, answer: "", parts: first ? [{ ...first, hidden: true, id: "secret-job", name: "Secret job" }, ...others, first] : [] };
    const written = planned("2027-01-03 06:00", "2027-01-03 07:00", {}, "secret-job");
    const { files, mistakes } = buildSite(
        withHidden,
        {
            comments: [],
            issues: [
                written,
                issue({ body: "<!-- plainstatus:1798624800000 secret-job -->", labels: [{ name: "plainstatus" }], user: { login: "app[bot]", type: "Bot" } }),
            ],
        },
        { now: NOW, render: (built) => JSON.stringify(built) },
    );

    expect(mistakes).toHaveLength(1);
    expect(files["index.html"]).toContain(first?.name);
    expect(JSON.stringify(files)).not.toMatch(HIDDEN);
});

it.each([
    [undefined, 8],
    [["en", "de"] as const, 2],
    [[], 1],
])("the page offers the languages of its configuration, and always its own first: %s", (languages, count) => {
    const { files } = buildSite(
        { ...page, answer: "", language: "de", languages: languages && [...languages] },
        { comments: [], issues: [] },
        { now: NOW, render: () => "" },
    );
    const { data } = JSON.parse(String(files["page.json"])) as { data: { languages: string[] } };

    expect(data.languages).toHaveLength(count);
    expect(data.languages[0]).toBe("de");
});

describe("GitHub", () => {
    it("is read to the last page", async () => {
        const asked: string[] = [];
        const { issues } = await readIssues("example/status", "token", async (url) => {
            asked.push(url);

            const number = Number(new URL(url).searchParams.get("page"));

            return Response.json(url.includes("/comments") ? [] : Array.from({ length: number === 1 ? 100 : 3 }, () => issue()));
        });

        expect(issues).toHaveLength(103);
        expect(asked).toHaveLength(3);
    });

    it("stops the build when it does not answer, so an empty page is never published", async () => {
        await expect(readIssues("example/status", undefined, async () => new Response(null, { status: 403 }))).rejects.toThrow("GitHub answered 403");
    });
});
