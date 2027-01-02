/** Turns the issues of the page's repository into posts. The repository is public: only what the named authors and the checker wrote is taken. */
import type { ResolvedPage } from "./config.ts";
import { shownParts } from "./config.ts";
import type { CommentAnswer, IssueAnswer } from "./github.ts";
import type { Marks } from "./marker.ts";
import { LABEL, readMarks } from "./marker.ts";
import type { Post, Update } from "./page.ts";
import { isCalledOff } from "./page.ts";
import type { Planned, Repeats } from "./planned.ts";
import { APART, lastStartedBy } from "./planned.ts";
import type { Texts } from "./texts.ts";
import { TEXTS } from "./texts.ts";
import { fromWall, toWall } from "./zone.ts";

/** The headings of the issue forms, in every language there is. */
const FIELDS = ["ends", "parts", "repeats", "starts", "text", "weight"] as const;
const HEADINGS = Object.values(TEXTS).flatMap((texts) => FIELDS.map((field) => [field, texts[`form_${field}`]().toLowerCase()] as const));

/** What a form writes for a field that was left empty. */
const EMPTY = "_No response_";
const COMMENT = /<!--[\s\S]*?-->/gu;
const HEADING = "### ";
/** Where a remark begins, as in "Starts (Berlin time)", "Ends:" or "Starts - in the night". */
const REMARK = /[(,:–—-]/u;
const LIST_MARK = /^[-*] /u;
const TICKED = /^\[x\] /iu;
const LINE_BREAK = /\r?\n/u;
/** The end after the minutes stands only with a zone, and is checked by whoever reads the whole. */
const TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})([:.\d]*(?:Z|[+-]\d{2}:\d{2}))?$/u;

/** Reads `2027-01-03 06:00` as a time on the page's clocks, or a full time with its zone. */
export const readTime = (text: string, timeZone: string): string | undefined => {
    const match = TIME.exec(text);
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = (match?.slice(1, 6) ?? []).map(Number);
    const written = Date.UTC(year, month - 1, day, hour, minute);
    const date = new Date(written);

    // 30 February would be read as 2 March, and a month 13 as the next year's first.
    if (!match || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) {
        return undefined;
    }

    if (match[6] !== undefined) {
        const full = new Date(text);

        return Number.isNaN(full.getTime()) ? undefined : full.toISOString();
    }

    return new Date(fromWall(written, timeZone)).toISOString();
};

type Field = (typeof FIELDS)[number];
type Sections = Partial<Record<Field, string>>;

const nameOf = (heading: string): string => (heading.split(REMARK, 1)[0] ?? "").trim().toLowerCase();

const sectionsOf = (body: string): { rest: string; sections: Sections } => {
    const sections: Sections = {};
    const rest: string[] = [];
    let current: Field | undefined;

    for (const line of body.replaceAll(COMMENT, "").replaceAll("\r\n", "\n").split("\n")) {
        const heading = line.startsWith(HEADING) ? nameOf(line.slice(HEADING.length)) : undefined;

        if (heading === undefined) {
            if (current) {
                sections[current] = `${sections[current] ?? ""}${line}\n`;
            } else {
                rest.push(line);
            }
        } else {
            // The whole heading, or an ordinary one such as "Final update" would be taken for "Fin".
            [current] = HEADINGS.find(([, name]) => heading === name) ?? [];

            if (!current) {
                rest.push(line);
            }
        }
    }

    const filled = Object.entries(sections).map(([key, value]) => [key, value.trim() === EMPTY ? "" : value.trim()]);

    return { rest: rest.join("\n").trim(), sections: Object.fromEntries(filled) as Sections };
};

const WEIGHTS = ["note", "outage", "problem"] as const;

const EVERY = ["day", "month", "never", "week"] as const;

/** One of the words a dropdown offers, in any language. Undefined: something else stands there. */
const wordOf = <Word extends string>(words: ReadonlyArray<Word>, nameOfWord: (texts: Texts, word: Word) => string, text: string): Word | undefined =>
    words.find((word) => Object.values(TEXTS).some((texts) => nameOfWord(texts, word).toLowerCase() === text.toLowerCase()));

const weightOf = (text: string): (typeof WEIGHTS)[number] | undefined => wordOf(WEIGHTS, (texts, weight) => texts[`weight_${weight}`](), text);

/** A form that nobody touched says "never". */
const repeatsOf = (text: string): (typeof EVERY)[number] | undefined =>
    text === "" || text.toLowerCase() === "none" ? "never" : wordOf(EVERY, (texts, every) => texts[`repeats_${every}`](), text);

interface Named {
    ids: string[];
    /** What names nothing here. */
    unknown: string[];
}

/**
 * Names or ids, or the name of a group for all its parts, as a list or with commas. A checkbox counts when it is ticked. A hidden part has no name here:
 * what stands in a post is public.
 */
const partsOf = (page: ResolvedPage, text = ""): Named => {
    const parts = shownParts(page);
    const isNamed = (word: string): boolean => parts.some(({ group, id, name }) => [group, id, name].some((entry) => entry?.toLowerCase() === word));
    const words = text
        .split(LINE_BREAK)
        .filter((line) => !line.includes("[ ]"))
        .map((line) => line.trim().replace(LIST_MARK, "").trim().replace(TICKED, "").trim())
        // A name can hold a comma itself.
        .flatMap((line) => (isNamed(line.toLowerCase()) ? [line] : line.split(",").map((word) => word.trim())))
        .filter(Boolean);
    const named = new Set(words.map((word) => word.toLowerCase()));

    return {
        ids: parts
            .filter(({ group, id, name }) => [group, id, name].some((entry) => entry !== undefined && named.has(entry.toLowerCase())))
            .map(({ id }) => id),
        unknown: words.filter((word) => !isNamed(word.toLowerCase())),
    };
};

/** What the kinds of post differ in. */
interface About extends Pick<Post, "endsAt" | "kind" | "parts" | "repeats" | "startsAt" | "weight"> {
    /** Something an author should repair, although the post appears. */
    mistake?: string;
}

const nobodyIsCalled = (unknown: string[]): string => `no part is called ${unknown.map((word) => `"${word}"`).join(" or ")}`;

const isoOf = (time: string): string => new Date(time).toISOString();

/** The checker knows better than GitHub when it began and ended. An issue that somebody opened again is not over. */
const automaticPost = (issue: IssueAnswer, { ids }: Named, { endedAt, parts: marked, startedAt }: Marks, page: ResolvedPage): About => {
    return {
        endsAt: issue.closed_at === null ? null : (endedAt ?? isoOf(issue.closed_at)),
        kind: "problem",
        // In the page's order, and without those that left the configuration.
        parts: marked
            ? shownParts(page)
                  .filter(({ id }) => marked.includes(id))
                  .map(({ id }) => id)
            : ids,
        startsAt: startedAt ?? isoOf(issue.created_at),
    };
};

/** A problem appears in any case: people need it now, and its parts can be repaired later. */
const problemPost = (issue: IssueAnswer, { ids, unknown }: Named, sections: Sections): About => {
    const weight = weightOf(sections.weight || "problem");
    const mistakes = [
        ...(unknown.length > 0 ? [nobodyIsCalled(unknown)] : []),
        ...(weight ? [] : [`"${sections.weight ?? ""}" is neither a note, a problem nor an outage`]),
    ];

    return {
        endsAt: issue.closed_at === null ? null : isoOf(issue.closed_at),
        kind: "problem",
        mistake: mistakes.length > 0 ? `is on the page, but ${mistakes.join(", and ")}` : undefined,
        parts: ids,
        startsAt: isoOf(issue.created_at),
        ...(weight !== undefined && weight !== "problem" && { weight }),
    };
};

interface Series {
    closedAt: string | null;
    endsAt: string | null;
    every: Repeats["every"];
    startsAt: string;
    zone: string;
}

/** Work that comes round again, until its issue is closed. Or what is wrong with it. */
const seriesOf = ({ closedAt, endsAt, every, startsAt, zone }: Series, parts: string[]): About | string => {
    if (endsAt === null) {
        return "it repeats, so write when it ends";
    }

    if (Date.parse(endsAt) - Date.parse(startsAt) >= APART[every]) {
        return "it lasts until it comes round again";
    }

    if (every === "month" && new Date(toWall(Date.parse(startsAt), zone)).getUTCDate() > 28) {
        return "not every month has its day, so start it on day 1 to 28";
    }

    const series = { endsAt, repeats: { every, from: startsAt, zone }, startsAt };

    if (closedAt === null) {
        return { ...series, kind: "planned", parts };
    }

    // Closing ends the series. What is left is the last time it ran, or nothing: called off.
    const last = lastStartedBy(series, Date.parse(closedAt));

    return last
        ? { endsAt: closedAt < last.endsAt ? closedAt : last.endsAt, kind: "planned", parts, startsAt: last.startsAt }
        : { endsAt: closedAt, kind: "planned", parts, startsAt };
};

/** Or what is wrong with it. Planned work silences the checks, so nothing in it is guessed. */
const plannedPost = (issue: IssueAnswer, { ids, unknown }: Named, sections: Sections, timeZone: string): About | string => {
    const startsAt = readTime(sections.starts ?? "", timeZone);
    const endsAt = sections.ends ? readTime(sections.ends, timeZone) : null;

    if (startsAt === undefined || endsAt === undefined) {
        return "write its times like 2027-01-03 06:00";
    }

    if (endsAt !== null && endsAt <= startsAt) {
        return "it ends before it starts";
    }

    if (unknown.length > 0) {
        return nobodyIsCalled(unknown);
    }

    const every = repeatsOf(sections.repeats ?? "");

    if (every === undefined) {
        return `"${sections.repeats ?? ""}" is neither never, every day, every week nor every month`;
    }

    const closedAt = issue.closed_at === null ? null : isoOf(issue.closed_at);

    if (every !== "never") {
        return seriesOf({ closedAt, endsAt, every, startsAt, zone: timeZone }, ids);
    }

    // Work that ended early ends when its issue is closed. Closed later, it ended as planned.
    const isEarly = closedAt !== null && (endsAt === null || closedAt < endsAt);

    return { endsAt: isEarly ? closedAt : endsAt, kind: "planned", parts: ids, startsAt };
};

export interface Published {
    /** What an author should repair, in words. */
    mistakes: string[];
    posts: Post[];
}

/** Newest first. */
export const postsFrom = (page: ResolvedPage, issues: IssueAnswer[], comments: CommentAnswer[]): Published => {
    const authors = new Set(page.posts?.authors.map((name) => name.toLowerCase()));
    const isAuthor = (user: IssueAnswer["user"]): boolean => user !== null && authors.has(user.login.toLowerCase());
    const mistakes: string[] = [];

    const posts = issues.flatMap((issue): Post[] => {
        const body = issue.body ?? "";
        const marks = readMarks(body);
        // The label as well, as the owner may rewrite the whole text.
        const isAutomatic = issue.user?.type === "Bot" && (marks.startedAt !== undefined || issue.labels?.some(({ name }) => name === LABEL) === true);

        // Closed as "not planned" takes a post back.
        if (issue.pull_request || issue.state_reason === "not_planned" || !(isAutomatic || isAuthor(issue.user))) {
            return [];
        }

        const { rest, sections } = sectionsOf(body);
        const named = partsOf(page, sections.parts);
        const name = `#${String(issue.number)} "${issue.title}"`;
        let about: About | string;

        if (isAutomatic) {
            about = automaticPost(issue, named, marks, page);
        } else {
            about = sections.starts === undefined ? problemPost(issue, named, sections) : plannedPost(issue, named, sections, page.timeZone);
        }

        if (typeof about === "string") {
            mistakes.push(`${name} is not on the page: ${about}.`);

            return [];
        }

        const { mistake, ...times } = about;

        if (mistake !== undefined) {
            mistakes.push(`${name} ${mistake}.`);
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

        return [{ ...times, number: issue.number, title: issue.title.trim(), updates }];
    });

    return { mistakes, posts: posts.toSorted((a, b) => b.startsAt.localeCompare(a.startsAt)) };
};

/** What the checker must know: work that runs or is still to come. */
export const plannedFrom = (posts: Post[], now: number): Planned[] =>
    posts
        .filter((post) => post.kind === "planned" && !isCalledOff(post) && (post.endsAt === null || Date.parse(post.endsAt) > now))
        .map(({ endsAt, number, parts, repeats, startsAt, title }) => {
            return { endsAt, number, parts, repeats, startsAt, title };
        });
