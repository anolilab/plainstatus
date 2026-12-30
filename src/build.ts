/** Everything the page's repository publishes, as files. */
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ResolvedPage } from "./config.ts";
import { shownParts } from "./config.ts";
import { feedOf } from "./feed.ts";
import type { CommentAnswer, IssueAnswer } from "./github.ts";
import { plannedFrom, postsFrom } from "./issues.ts";
import { DAY, DAYS_SHOWN } from "./limits.ts";
import type { Built, PageData, Post } from "./page.ts";

const STYLE = /<style|\sstyle=/iu;

export type Render = (built: Built) => string;

export interface Site {
    files: Record<string, string>;
    mistakes: string[];
}

export const buildSite = (
    page: ResolvedPage & { answer: string },
    { comments, issues }: { comments: CommentAnswer[]; issues: IssueAnswer[] },
    { logo, now, render }: { logo?: string; now: number; render: Render },
): Site => {
    // Inside of the page its styles are not allowed, and beside it `currentColor` has no colour to take.
    if (logo?.includes("currentColor") && STYLE.test(logo)) {
        throw new Error('The logo has both currentColor and styles. Write the other colours as fill="…" and stroke="…"');
    }

    const { mistakes, posts } = postsFrom(page, issues, comments);
    const isRecent = ({ endsAt }: Post): boolean => endsAt === null || now - Date.parse(endsAt) < DAYS_SHOWN * DAY;
    const recent = posts.filter((post) => isRecent(post));
    const { answer, contact, credit = true, home, language, name, timeZone, url } = page;
    const shared: Omit<PageData, "posts" | "view"> = {
        answer,
        contact,
        hasArchive: recent.length < posts.length,
        hasCredit: credit,
        home,
        language,
        logo,
        name,
        // Never the checks: this is written into the page.
        parts: shownParts(page).map(({ about, group, id, name: partName, problem }) => {
            return { about, group, id, name: partName, problem };
        }),
        timeZone,
        url,
    };
    const start: Built = { builtAt: now, data: { ...shared, posts: recent, view: "now" } };

    return {
        files: {
            "archive.html": render({ builtAt: now, data: { ...shared, posts, view: "archive" } }),
            "feed.xml": feedOf(page, posts, now),
            "index.html": render(start),
            "page.json": JSON.stringify(start),
            "planned.json": JSON.stringify(plannedFrom(posts, now)),
        },
        mistakes,
    };
};

/** `assets` is the folder with the page's script, style and font. */
export const writeSite = async (out: string, assets: string, files: Site["files"]): Promise<void> => {
    await mkdir(out, { recursive: true });
    await cp(assets, join(out, "assets"), { recursive: true });
    await Promise.all(Object.entries(files).map(async ([name, content]) => await writeFile(join(out, name), content)));
};
