/** Everything the page's repository publishes, as files. */
import type { PageConfig } from "./config.ts";
import { feedOf } from "./feed.ts";
import type { CommentAnswer, IssueAnswer } from "./issues.ts";
import { plannedFrom, postsFrom } from "./issues.ts";
import type { PageData, Post } from "./page.ts";

const SHOWN = 90 * 24 * 60 * 60_000;

export type Render = (data: PageData, builtAt: number) => string;

export interface Site {
    files: Record<string, string>;
    mistakes: string[];
}

export const buildSite = (
    page: PageConfig & { checker: string },
    { comments, issues }: { comments: CommentAnswer[]; issues: IssueAnswer[] },
    { logo, now, render }: { logo?: string; now: number; render: Render },
): Site => {
    const { mistakes, posts } = postsFrom(page, issues, comments);
    const isRecent = ({ endsAt }: Post): boolean => endsAt === null || now - Date.parse(endsAt) < SHOWN;
    const recent = posts.filter((post) => isRecent(post));
    const data: Omit<PageData, "posts" | "view"> = {
        answer: new URL(`${page.id}.json`, page.checker.endsWith("/") ? page.checker : `${page.checker}/`).href,
        contact: page.contact,
        hasArchive: recent.length < posts.length,
        hasCredit: page.credit ?? true,
        home: page.home,
        language: page.language ?? "en",
        logo,
        name: page.name,
        // Never the checks: this is written into the page.
        parts: page.parts.map(({ about, group, id, name, problem }) => {
            return { about, group, id, name, problem };
        }),
        timeZone: page.timeZone ?? "UTC",
        url: page.url.endsWith("/") ? page.url : `${page.url}/`,
    };

    return {
        files: {
            "archive.html": render({ ...data, posts, view: "archive" }, now),
            "feed.xml": feedOf(page, posts, now),
            "index.html": render({ ...data, posts: recent, view: "now" }, now),
            "planned.json": JSON.stringify(plannedFrom(posts, now)),
        },
        mistakes,
    };
};
