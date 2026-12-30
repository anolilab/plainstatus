/** The one sentence at the top. Pure, so every case has a test. */
import { DAY, DAYS_SHOWN, SILENT_AFTER } from "../src/limits.ts";
import type { PageData, Post } from "../src/page.ts";
import { isOver, minutesOf } from "../src/page.ts";
import { isPlannedAt } from "../src/planned.ts";
import type { PublicState, PublicStatus } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import type { Clock } from "./clock.ts";
import type { LivePart } from "./live.ts";
import { joinParts } from "./live.ts";

/** `asking` before the first answer, `silent` when none comes, `offline` when the visitor has no network. */
export type Answer = PublicStatus | "asking" | "offline" | "silent";

export interface Said {
    /** Small and quiet, below the text. */
    detail?: string;
    since?: string;
    text?: string;
    title: string;
    tone: PublicState;
}

/** A checker that has not checked for long is as good as none. An old "works" is never shown. */
export const freshen = (answer: Answer, now: number): Answer =>
    typeof answer === "object" && (answer.checkedAt === null || now - Date.parse(answer.checkedAt) > SILENT_AFTER) ? "silent" : answer;

/** It was good when it came, and got old here, because nobody asked or nobody could. That says nothing about the checker. */
export const isOutdated = (answer: Answer, heardAt: number, now: number): boolean =>
    typeof freshen(answer, heardAt) === "object" && freshen(answer, now) === "silent";

const SENTENCE_END = /[.!?…。]$/u;
const asSentence = (title: string): string => (SENTENCE_END.test(title) ? title : `${title}.`);

const earliest = (times: (string | null)[]): string | undefined => times.filter((time) => time !== null).toSorted((a, b) => a.localeCompare(b))[0];

const namesOf = (parts: LivePart[]): string => parts.map(({ name }) => name).join(", ");

const inState = (parts: LivePart[], state: PublicState): LivePart[] => parts.filter((part) => part.state === state);

const isBad = ({ state }: LivePart): boolean => state === "down" || state === "slow";

/** Everything about the parts that nothing was said about yet. "All else works" only when that is true. */
const besides = (data: PageData, parts: LivePart[], said: LivePart[]): string => {
    const texts = TEXTS[data.language];
    const rest = parts.filter((part) => !said.includes(part));

    if (rest.every(({ state }) => state === "works")) {
        return rest.length > 0 ? texts.elseWorks : "";
    }

    return [
        ...(["down", "slow", "planned"] as const).flatMap((state) => {
            const named = inState(rest, state);

            return named.length > 0 ? [`${texts.states[state]}: ${namesOf(named)}.`] : [];
        }),
        ...(inState(rest, "unknown").length > 0 ? [texts.noResult(namesOf(inState(rest, "unknown")))] : []),
    ].join(" ");
};

/** A part of a group is named with it, as "Preview" alone does not say which one. */
const fullName = ({ group, name }: LivePart): string => (group === undefined ? name : `${name} (${group})`);

const fromChecks = (data: PageData, parts: LivePart[]): Said => {
    const texts = TEXTS[data.language];
    const tone = inState(parts, "down").length > 0 ? "down" : "slow";
    const worst = inState(parts, tone);
    const [only] = worst;
    let title = tone === "down" ? texts.severalDown(data.name) : texts.severalSlow(data.name);

    if (only && worst.length === 1) {
        title = tone === "down" ? (only.problem ?? texts.partDown(fullName(only))) : texts.partSlow(fullName(only));
    } else if (tone === "down" && worst.length === parts.length) {
        title = texts.isDown(data.name);
    }

    return {
        detail: besides(data, parts, worst),
        since: earliest(worst.map(({ since }) => since)),
        text: texts.foundByChecks,
        title: asSentence(title),
        tone,
    };
};

/** The last day the checks found a problem, and the most minutes one part had. A short problem gets no post, so the posts alone do not know. */
const lastBadDay = (parts: LivePart[]): { day: string; minutes: number } | undefined => {
    const bad = parts.flatMap(({ days }) => days).filter(({ down, slow }) => down + slow > 0);
    const day = bad
        .map((entry) => entry.day)
        .toSorted((a, b) => a.localeCompare(b))
        .at(-1);

    return day === undefined ? undefined : { day, minutes: Math.max(...bad.filter((entry) => entry.day === day).map(({ down, slow }) => down + slow)) };
};

const historyOf = (data: PageData, parts: LivePart[], clock: Clock, now: number): string | undefined => {
    const texts = TEXTS[data.language];
    const post = data.posts.find((entry) => entry.kind === "problem" && isOver(entry, now));
    const found = lastBadDay(parts);

    if (found && (post?.endsAt ?? "").slice(0, 10) < found.day) {
        return texts.lastProblem(clock.date(found.day), texts.duration(found.minutes));
    }

    if (post) {
        return texts.lastProblem(clock.day(post.startsAt), texts.duration(minutesOf(post, now)));
    }

    const firstDay = earliest(parts.map(({ days }) => days[0]?.day ?? null));

    if (firstDay === undefined) {
        return undefined;
    }

    // Older days are forgotten, so the first one that is known is not when it began.
    return data.hasArchive || now - Date.parse(firstDay) >= (DAYS_SHOWN - 1) * DAY
        ? texts.noProblemFor(DAYS_SHOWN)
        : texts.noProblemSince(clock.date(firstDay));
};

/** What the checks add to a post. */
const besidePost = (data: PageData, post: Post, answer: Answer): string => {
    const texts = TEXTS[data.language];

    if (typeof answer !== "object") {
        return answer === "silent" ? texts.cannotCheck(data.name) : "";
    }

    const parts = joinParts(data.parts, answer);

    if (parts.every(({ state }) => state === "works")) {
        return texts.noProblemFound;
    }

    const bad = parts.filter((part) => isBad(part));

    // A post that names no parts is about the one that fails. When several do, nobody knows which.
    return besides(
        data,
        parts,
        bad.filter(({ id }) => (bad.length === 1 && post.parts.length === 0) || post.parts.includes(id)),
    );
};

/** What an author wrote leads, then what the checks found. */
const fromPost = (data: PageData, post: Post, answer: Answer, clock: Clock): Said => {
    const [newest] = post.updates;
    const written = newest ? `${TEXTS[data.language].writtenAt} ${clock.moment(newest.at)}.` : "";
    const isDown = typeof answer === "object" && answer.parts.some(({ state }) => state === "down");

    return {
        detail: [written, besidePost(data, post, answer)].filter(Boolean).join(" "),
        since: post.startsAt,
        text: newest?.text,
        title: asSentence(post.title),
        tone: isDown ? "down" : "slow",
    };
};

const fromPlan = (data: PageData, work: Post, clock: Clock): Said => {
    const texts = TEXTS[data.language];

    return {
        detail: work.endsAt === null ? texts.endUnknown : `${texts.until} ${clock.moment(work.endsAt)}.`,
        since: work.startsAt,
        text: work.updates[0]?.text,
        title: asSentence(texts.plannedNow(work.title)),
        tone: "planned",
    };
};

const fromStatus = (data: PageData, status: PublicStatus, clock: Clock, now: number): Said => {
    const texts = TEXTS[data.language];
    const parts = joinParts(data.parts, status);
    const unknown = inState(parts, "unknown");

    if (unknown.length === parts.length) {
        return { text: texts.cannotCheckHint, title: texts.cannotCheck(data.name), tone: "unknown" };
    }

    if (parts.some((part) => isBad(part))) {
        return fromChecks(data, parts);
    }

    if (unknown.length > 0) {
        return { detail: texts.noResult(namesOf(unknown)), title: texts.cannotCheckAll, tone: "unknown" };
    }

    const work = data.posts.find((post) => post.kind === "planned" && isPlannedAt(post, now));

    if (work) {
        return fromPlan(data, work, clock);
    }

    // The checker can know of work before this page does.
    const planned = inState(parts, "planned");

    return planned.length > 0
        ? { since: earliest(planned.map(({ since }) => since)), title: asSentence(texts.plannedNow(namesOf(planned))), tone: "planned" }
        : { detail: historyOf(data, parts, clock, now), title: texts.works(data.name), tone: "works" };
};

export const say = (data: PageData, answer: Answer, clock: Clock, now: number): Said => {
    const texts = TEXTS[data.language];

    if (answer === "offline") {
        return { detail: texts.offlineHint, title: texts.offline, tone: "unknown" };
    }

    const open = data.posts.find((post) => post.kind === "problem" && !isOver(post, now));

    if (open) {
        return fromPost(data, open, answer, clock);
    }

    if (answer === "asking") {
        return { title: texts.checking(data.name), tone: "unknown" };
    }

    return answer === "silent" ? { text: texts.cannotCheckHint, title: texts.cannotCheck(data.name), tone: "unknown" } : fromStatus(data, answer, clock, now);
};
