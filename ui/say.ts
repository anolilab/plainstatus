/** The one sentence at the top. Pure, so every case has a test. */
import type { PageData, Post } from "../src/page.ts";
import { isOver, minutesOf } from "../src/page.ts";
import { isPlannedAt } from "../src/planned.ts";
import type { PublicStatus } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import type { Clock } from "./clock.ts";

/** `asking` before the first answer, `silent` when none comes, `offline` when the visitor has no network. */
export type Answer = PublicStatus | "asking" | "offline" | "silent";

export type Tone = "down" | "planned" | "slow" | "unknown" | "works";

export interface Said {
    /** Small and quiet, below the text. */
    detail?: string;
    since?: string;
    text?: string;
    title: string;
    tone: Tone;
}

const SILENT_AFTER = 10 * 60_000;

/** A checker that has not checked for long is as good as none. An old "works" is never shown. */
export const freshen = (answer: Answer, now: number): Answer =>
    typeof answer === "object" && (answer.checkedAt === null || now - Date.parse(answer.checkedAt) > SILENT_AFTER) ? "silent" : answer;

const SENTENCE_END = /[.!?…。]$/u;
const asSentence = (title: string): string => (SENTENCE_END.test(title) ? title : `${title}.`);

const earliest = (times: (string | null)[]): string | undefined => times.filter((time) => time !== null).toSorted((a, b) => a.localeCompare(b))[0];

type Parts = PublicStatus["parts"];

/** What is wrong beside what was already said. "All else works" only when that is true. */
const besides = (data: PageData, bad: Parts, said: Parts): string | undefined => {
    const texts = TEXTS[data.language];
    const rest = bad.filter((part) => !said.includes(part));

    if (rest.length === 0) {
        return bad.length < data.parts.length ? texts.elseWorks : undefined;
    }

    return (["down", "slow"] as const)
        .map((state) => [texts.states[state], rest.filter((part) => part.state === state).map(({ name }) => name)] as const)
        .filter(([, names]) => names.length > 0)
        .map(([word, names]) => `${word}: ${names.join(", ")}.`)
        .join(" ");
};

/** A part of a group is named with it, as "Preview" alone does not say which one. */
const fullName = (data: PageData, { id, name }: Parts[number]): string => {
    const group = data.parts.find((part) => part.id === id)?.group;

    return group === undefined ? name : `${name} (${group})`;
};

const fromChecks = (data: PageData, bad: PublicStatus["parts"]): Said => {
    const texts = TEXTS[data.language];
    const down = bad.filter(({ state }) => state === "down");
    const worst = down.length > 0 ? down : bad;
    const [only] = worst;
    const tone = down.length > 0 ? "down" : "slow";
    let title = tone === "down" ? texts.severalDown(data.name) : texts.severalSlow(data.name);

    if (only && worst.length === 1) {
        title =
            tone === "down"
                ? (data.parts.find(({ id }) => id === only.id)?.problem ?? texts.partDown(fullName(data, only)))
                : texts.partSlow(fullName(data, only));
    } else if (down.length === data.parts.length) {
        title = texts.isDown(data.name);
    }

    return {
        detail: besides(data, bad, worst),
        since: earliest(worst.map(({ since }) => since)),
        text: texts.foundByChecks,
        title: asSentence(title),
        tone,
    };
};

const allGood = (data: PageData, status: PublicStatus, clock: Clock, now: number): Said => {
    const texts = TEXTS[data.language];
    const last = data.posts.find((post) => post.kind === "problem" && isOver(post, now));
    const said: Said = { title: texts.works(data.name), tone: "works" };

    if (last) {
        return { ...said, detail: texts.lastProblem(clock.day(last.startsAt), texts.duration(minutesOf(last, now))) };
    }

    const firstDay = earliest(status.parts.map(({ days }) => days[0]?.day ?? null));

    return firstDay === undefined ? said : { ...said, detail: texts.noProblemSince(clock.day(`${firstDay}T12:00:00Z`)) };
};

/** What the checks add to a post. */
const besidePost = (data: PageData, post: Post, answer: Answer): string => {
    const texts = TEXTS[data.language];

    if (typeof answer !== "object") {
        return answer === "silent" ? texts.cannotCheck(data.name) : "";
    }

    const bad = answer.parts.filter(({ state }) => state === "down" || state === "slow");

    if (bad.length === 0) {
        return answer.parts.every(({ state }) => state === "works") ? texts.noProblemFound : "";
    }

    // A post that names no parts is about the one that fails. When several do, nobody knows which.
    const isTheOne = bad.length === 1 && post.parts.length === 0;
    const said = bad.filter(({ id }) => isTheOne || post.parts.includes(id));
    const isAllKnown = answer.parts.every(({ state }) => state !== "unknown" && state !== "planned");

    return isAllKnown || said.length < bad.length ? (besides(data, bad, said) ?? "") : "";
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
    const bad = status.parts.filter(({ state }) => state === "down" || state === "slow");
    const unknown = status.parts.filter(({ state }) => state === "unknown");
    const noResult = texts.noResult(unknown.map(({ name }) => name).join(", "));

    if (unknown.length === status.parts.length) {
        return { text: texts.cannotCheckHint, title: texts.cannotCheck(data.name), tone: "unknown" };
    }

    if (bad.length > 0) {
        const said = fromChecks(data, bad);

        return unknown.length > 0 ? { ...said, detail: noResult } : said;
    }

    if (unknown.length > 0) {
        return { detail: noResult, title: texts.cannotCheckAll, tone: "unknown" };
    }

    const work = data.posts.find((post) => post.kind === "planned" && isPlannedAt(post, now));

    return work ? fromPlan(data, work, clock) : allGood(data, status, clock, now);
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
