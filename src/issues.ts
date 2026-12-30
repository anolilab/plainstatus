/** Turns the issues of the page's repository into posts. The repository is public: only what the named authors and the checker wrote is taken. */
import type { PageConfig } from "./config.ts";
import type { Post, Update } from "./page.ts";
import type { Planned } from "./planned.ts";

export interface IssueAnswer {
    body: string | null;
    closed_at: string | null;
    created_at: string;
    html_url?: string;
    number: number;
    pull_request?: unknown;
    state_reason?: string | null;
    title: string;
    user: { login: string; type: string } | null;
}

export interface CommentAnswer {
    body: string | null;
    created_at: string;
    issue_url: string;
    user: { login: string; type: string } | null;
}

/** The headings of the issue forms, in every language there is. */
const HEADINGS = {
    ends: ["ends", "ende"],
    parts: ["parts", "teile"],
    starts: ["starts", "beginn"],
    text: ["what happens", "was passiert"],
} as const;

/** What a form writes for a field that was left empty. */
const EMPTY = "_No response_";
const COMMENT = /<!--[\s\S]*?-->/gu;
const HEADING = "### ";
const LIST_MARK = /^[-*] /u;
const TICKED = /^\[x\] /iu;
const SEPARATOR = /[\n,]/u;
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/u;
const FULL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;
const MARKER = /<!-- plainstatus:(\d+) ([a-z0-9,-]*) ?-->/u;
const END_MARKER = /<!-- plainstatus-end:(\d+) -->/u;

/** How far a zone's clocks are ahead at a moment. */
const offsetOf = (time: number, timeZone: string): number => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", { day: "numeric", hour: "numeric", hourCycle: "h23", minute: "numeric", month: "numeric", timeZone, year: "numeric" })
            .formatToParts(time)
            .map(({ type, value }) => [type, Number(value)]),
    );

    return Date.UTC(parts["year"] ?? 0, (parts["month"] ?? 1) - 1, parts["day"], parts["hour"], parts["minute"]) - Math.floor(time / 60_000) * 60_000;
};

/** Reads `2027-01-03 06:00` as a time on the page's clocks, or a full time with its zone. */
export const readTime = (text: string, timeZone: string): string | undefined => {
    if (FULL_TIME.test(text)) {
        return new Date(text).toISOString();
    }

    const [, year, month, day, hour, minute] = (LOCAL_TIME.exec(text) ?? []).map(Number);

    if (year === undefined || month === undefined || day === undefined || hour === undefined || minute === undefined) {
        return undefined;
    }

    const written = Date.UTC(year, month - 1, day, hour, minute);

    if (new Date(written).getUTCDate() !== day || hour > 23 || minute > 59) {
        return undefined;
    }

    // Twice, as the first guess can lie on the other side of a change of the clocks.
    const guess = written - offsetOf(written, timeZone);

    return new Date(written - offsetOf(guess, timeZone)).toISOString();
};

const sectionsOf = (body: string): { rest: string; sections: Partial<Record<keyof typeof HEADINGS, string>> } => {
    const sections: Partial<Record<keyof typeof HEADINGS, string>> = {};
    const rest: string[] = [];
    let current: keyof typeof HEADINGS | undefined;

    for (const line of body.replaceAll(COMMENT, "").replaceAll("\r\n", "\n").split("\n")) {
        const heading = line.startsWith(HEADING) ? line.slice(HEADING.length).trim().toLowerCase() : undefined;

        if (heading === undefined) {
            if (current) {
                sections[current] = `${sections[current] ?? ""}${line}\n`;
            } else {
                rest.push(line);
            }
        } else {
            // A heading ends in a remark, such as "Starts (Berlin time)".
            current = (Object.keys(HEADINGS) as (keyof typeof HEADINGS)[]).find((key) => HEADINGS[key].some((name) => heading.startsWith(name)));

            if (!current) {
                rest.push(line);
            }
        }
    }

    const filled = Object.entries(sections).map(([key, value]) => [key, value.trim() === EMPTY ? "" : value.trim()]);

    return { rest: rest.join("\n").trim(), sections: Object.fromEntries(filled) as typeof sections };
};

/** Names or ids, or the name of a group for all its parts, as a list or with commas. A checkbox counts when it is ticked. */
const partsOf = (page: PageConfig, text = ""): string[] => {
    const words = new Set(
        text
            .split(SEPARATOR)
            .filter((line) => !line.includes("[ ]"))
            .map((line) => line.trim().replace(LIST_MARK, "").trim().replace(TICKED, "").trim().toLowerCase()),
    );

    return page.parts
        .filter(({ group, id, name }) => [group, id, name].some((word) => word !== undefined && words.has(word.toLowerCase())))
        .map(({ id }) => id);
};

const timeOf = (match: RegExpExecArray | null): string | undefined => (match ? new Date(Number(match[1])).toISOString() : undefined);

export interface Published {
    /** What an author should repair, in words. */
    mistakes: string[];
    posts: Post[];
}

/** Newest first. */
export const postsFrom = (page: PageConfig, issues: IssueAnswer[], comments: CommentAnswer[]): Published => {
    const authors = new Set((page.authors ?? []).map((name) => name.toLowerCase()));
    const isAuthor = (user: IssueAnswer["user"]): boolean => user !== null && authors.has(user.login.toLowerCase());
    const mistakes: string[] = [];

    const posts = issues.flatMap((issue): Post[] => {
        const body = issue.body ?? "";
        const isAutomatic = issue.user?.type === "Bot" && MARKER.test(body);

        // Closed as "not planned" takes a post back.
        if (issue.pull_request || issue.state_reason === "not_planned" || !(isAutomatic || isAuthor(issue.user))) {
            return [];
        }

        const { rest, sections } = sectionsOf(body);
        const timeZone = page.timeZone ?? "UTC";
        const isPlanned = sections.starts !== undefined;
        const starts = isPlanned ? readTime(sections.starts ?? "", timeZone) : (timeOf(MARKER.exec(body)) ?? issue.created_at);
        const ends = sections.ends ? readTime(sections.ends, timeZone) : null;

        if (starts === undefined || ends === undefined) {
            mistakes.push(`#${String(issue.number)} "${issue.title}" is not on the page: write its times like 2027-01-03 06:00.`);

            return [];
        }

        const written = [rest, sections.text].filter(Boolean).join("\n\n");
        const updates: Update[] = [
            ...(written ? [{ at: issue.created_at, text: written }] : []),
            ...comments
                .filter((comment) => comment.issue_url.endsWith(`/issues/${String(issue.number)}`) && isAuthor(comment.user))
                .map((comment) => {
                    return { at: comment.created_at, text: (comment.body ?? "").replaceAll(COMMENT, "").trim() };
                })
                .filter(({ text }) => text !== ""),
        ].toSorted((a, b) => b.at.localeCompare(a.at));
        const closed = timeOf(END_MARKER.exec(body)) ?? (issue.closed_at === null ? null : new Date(issue.closed_at).toISOString());
        // Work that ended early ends when its issue is closed. Closed later, it ended as planned.
        const isEarly = closed !== null && (ends === null || closed < ends);
        const marked = MARKER.exec(body)?.[2]?.split(",") ?? [];

        return [
            {
                endsAt: isPlanned && !isEarly ? ends : closed,
                kind: isPlanned ? "planned" : "problem",
                number: issue.number,
                parts: isAutomatic ? page.parts.filter(({ id }) => marked.includes(id)).map(({ id }) => id) : partsOf(page, sections.parts),
                startsAt: new Date(starts).toISOString(),
                title: issue.title.trim(),
                updates,
            },
        ];
    });

    return { mistakes, posts: posts.toSorted((a, b) => b.startsAt.localeCompare(a.startsAt)) };
};

/** What the checker must know: work that runs or is still to come. Work that was called off before it began ends before it starts. */
export const plannedFrom = (posts: Post[], now: number): Planned[] =>
    posts
        .filter(({ endsAt, kind, startsAt }) => kind === "planned" && (endsAt === null || (Date.parse(endsAt) > now && endsAt > startsAt)))
        .map(({ endsAt, parts, startsAt }) => {
            return { endsAt, parts, startsAt };
        });
