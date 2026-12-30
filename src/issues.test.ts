import { describe, expect, it } from "vitest";

import type { PageConfig } from "./config.ts";
import { http } from "./config.ts";
import { feedOf } from "./feed.ts";
import { readIssues } from "./github.ts";
import type { CommentAnswer, IssueAnswer } from "./issues.ts";
import { plannedFrom, postsFrom, readTime } from "./issues.ts";

const page: PageConfig = {
    authors: ["Owner"],
    id: "example",
    name: "Example",
    parts: [
        { check: http("https://example.com"), id: "site", name: "Website" },
        { check: http("https://example.com"), group: "Documents", id: "files", name: "Reading files" },
    ],
    repository: "example/status",
    timeZone: "Europe/Berlin",
    url: "https://status.example.com",
};
const owner = { login: "owner", type: "User" };
const issue = (over: Partial<IssueAnswer> = {}): IssueAnswer => {
    return { body: "It is slow.", closed_at: null, created_at: "2026-12-30T10:00:00Z", number: 1, title: "Slow", user: owner, ...over };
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
const planned = (starts: string, ends: string, over: Partial<IssueAnswer> = {}): IssueAnswer =>
    issue({ body: `### Starts\n\n${starts}\n\n### Ends\n\n${ends}\n\n### Parts\n\nReading files\n\n### What happens\n\nNo files.`, title: "Move", ...over });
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

    it("about planned work has the times on the page's clocks", () => {
        expect(only(planned("2027-01-03 06:00", "2027-01-03 07:30"))).toMatchObject({
            endsAt: "2027-01-03T06:30:00.000Z",
            kind: "planned",
            parts: ["files"],
            startsAt: "2027-01-03T05:00:00.000Z",
            updates: [{ text: "No files." }],
        });
    });

    it("names a group for all its parts", () => {
        expect(only(issue({ body: "### Parts\n\ndocuments" }))?.parts).toEqual(["files"]);
    });

    it("about planned work without an end lasts until it is closed", () => {
        expect(only(planned("2026-12-30 11:00", "_No response_"))?.endsAt).toBeNull();
        expect(only(planned("2026-12-30 11:00", "_No response_", { closed_at: "2026-12-30T11:00:00Z" }))?.endsAt).toBe("2026-12-30T11:00:00.000Z");
        expect(only(planned("2026-12-30 11:00", "2026-12-30 14:00", { closed_at: "2026-12-30T11:00:00Z" }))?.endsAt).toBe("2026-12-30T11:00:00.000Z");
        expect(only(planned("2026-12-30 11:00", "2026-12-30 14:00", { closed_at: "2026-12-31T11:00:00Z" }))?.endsAt).toBe("2026-12-30T13:00:00.000Z");
    });

    it("with a time nobody can read is named, and the others appear", () => {
        const { mistakes, posts } = postsFrom(page, [planned("tomorrow", "", { number: 7 }), issue()], []);

        expect(mistakes).toEqual(['#7 "Move" is not on the page: write its times like 2027-01-03 06:00.']);
        expect(posts).toHaveLength(1);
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

        expect(plannedFrom(posts, NOW)).toEqual([{ endsAt: "2027-01-03T06:00:00.000Z", parts: ["files"], startsAt: "2027-01-03T05:00:00.000Z" }]);
    });
});

describe("the feed", () => {
    it("escapes what a post says and leaves the future out of its dates", () => {
        const { posts } = postsFrom(
            page,
            [issue({ body: "a < b & c", title: "<script>" }), planned("2027-01-03 06:00", "2027-01-03 07:00", { number: 2 })],
            [],
        );
        const feed = feedOf(page, posts, NOW);

        expect(feed).toContain("<title>&lt;script&gt;</title>");
        expect(feed).toContain("a &lt; b &amp; c");
        expect(feed).toContain("<id>https://status.example.com/archive.html#post-1</id>");
        expect(feed).not.toContain("2027");
    });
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
