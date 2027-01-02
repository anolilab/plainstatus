/** Everything the page's repository publishes, as files. */
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { BrandFiles } from "./brand.ts";
import type { ResolvedPage } from "./config.ts";
import { shownParts } from "./config.ts";
import { feedOf } from "./feed.ts";
import type { CommentAnswer, IssueAnswer } from "./github.ts";
import { plannedFrom, postsFrom } from "./issues.ts";
import { DAY, DAYS_SHOWN } from "./limits.ts";
import type { Built, PageData, Post } from "./page.ts";
import { occurrenceAt } from "./planned.ts";
import type { Language } from "./texts.ts";
import { TEXTS } from "./texts.ts";

export type Render = (built: Built) => string;

export interface Site {
    files: Record<string, string | Uint8Array>;
    mistakes: string[];
}

const NO_BRAND: BrandFiles = { data: { hasCredit: true }, files: {} };

export const buildSite = (
    page: ResolvedPage & { answer: string },
    { comments, issues }: { comments: CommentAnswer[]; issues: IssueAnswer[] },
    { brand = NO_BRAND, now, render }: { brand?: BrandFiles; now: number; render: Render },
): Site => {
    const published = postsFrom(page, issues, comments);
    const { mistakes } = published;
    // What repeats is written with its next time, which a checker of an older version understands too.
    const posts = published.posts.map((post) => occurrenceAt(post, now)).toSorted((a, b) => b.startsAt.localeCompare(a.startsAt));
    const isRecent = ({ endsAt }: Post): boolean => endsAt === null || now - Date.parse(endsAt) < DAYS_SHOWN * DAY;
    const recent = posts.filter((post) => isRecent(post));
    const { answer, contact, home, language, languages = Object.keys(TEXTS) as Language[], links, name, timeZone, url } = page;
    const shared: Omit<PageData, "posts" | "view"> = {
        ...brand.data,
        answer,
        contact,
        hasArchive: recent.length < posts.length,
        home,
        language,
        languages: [...new Set([language, ...languages])],
        links,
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
            ...brand.files,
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
