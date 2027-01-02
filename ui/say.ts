/** The one sentence at the top. Pure, so every case has a test. */
import { DAY, DAYS_SHOWN, SILENT_AFTER } from "../src/limits.ts";
import type { Post } from "../src/page.ts";
import { isOver, isProblem, minutesOf } from "../src/page.ts";
import { isPlannedAt, occurrenceAt } from "../src/planned.ts";
import type { PublicState, PublicStatus } from "../src/rules.ts";
import type { LivePart } from "./live.ts";
import { joinParts } from "./live.ts";
import type { Scene } from "./show.ts";
import { stateWord } from "./show.ts";

/** `asking` before the first answer, `silent` when none comes, `offline` when the visitor has no network, `new` before the first check of all. */
export type Answer = PublicStatus | "asking" | "new" | "offline" | "silent";

export interface Said {
    /** Small and quiet, below the text. */
    detail?: string;
    /** The title and the text are the owner's, in the owner's language. */
    isWritten?: true;
    since?: string;
    text?: string;
    title: string;
    tone: PublicState;
}

/** A checker that has not checked for long is as good as none. An old "works" is never shown. */
export const freshen = (answer: Answer, now: number): Answer => {
    if (typeof answer !== "object") {
        return answer;
    }

    // It never counted a minute. Nothing is broken: it was put online just now, and believes nothing before three checks.
    if (answer.parts.every(({ days, state }) => state === "unknown" && days.length === 0)) {
        return "new";
    }

    return answer.checkedAt === null || now - Date.parse(answer.checkedAt) > SILENT_AFTER ? "silent" : answer;
};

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
const besides = ({ texts }: Scene, parts: LivePart[], said: LivePart[]): string => {
    const rest = parts.filter((part) => !said.includes(part));

    if (rest.every(({ state }) => state === "works")) {
        return rest.length > 0 ? texts.else_works() : "";
    }

    return [
        ...(["down", "slow", "planned"] as const).flatMap((state) => {
            const named = inState(rest, state);

            return named.length > 0 ? [`${stateWord(texts, state)}: ${namesOf(named)}.`] : [];
        }),
        ...(inState(rest, "unknown").length > 0 ? [texts.no_result({ parts: namesOf(inState(rest, "unknown")) })] : []),
    ].join(" ");
};

/** A part of a group is named with it, as "Preview" alone does not say which one. */
const fullName = ({ group, name }: LivePart): string => (group === undefined ? name : `${name} (${group})`);

const fromChecks = (scene: Scene, parts: LivePart[]): Said => {
    const { data, texts } = scene;
    const { name } = data;
    const tone = inState(parts, "down").length > 0 ? "down" : "slow";
    const worst = inState(parts, tone);
    const [only] = worst;
    let title = tone === "down" ? texts.several_down({ name }) : texts.several_slow({ name });

    if (only && worst.length === 1) {
        title = tone === "down" ? (only.problem ?? texts.part_down({ part: fullName(only) })) : texts.part_slow({ part: fullName(only) });
    } else if (tone === "down" && worst.length === parts.length) {
        title = texts.is_down({ name });
    }

    return {
        detail: besides(scene, parts, worst),
        since: earliest(worst.map(({ since }) => since)),
        text: texts.found_by_checks(),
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

const historyOf = ({ clock, data, now, texts }: Scene, parts: LivePart[]): string | undefined => {
    const post = data.posts.find((entry) => isProblem(entry) && isOver(entry, now));
    const found = lastBadDay(parts);

    if (found && (post?.endsAt ?? "").slice(0, 10) < found.day) {
        return texts.last_problem({ day: clock.date(found.day), duration: clock.duration(found.minutes) });
    }

    if (post) {
        return texts.last_problem({ day: clock.day(post.startsAt), duration: clock.duration(minutesOf(post, now)) });
    }

    const firstDay = earliest(parts.map(({ days }) => days[0]?.day ?? null));

    if (firstDay === undefined) {
        return undefined;
    }

    // Older days are forgotten, so the first one that is known is not when it began.
    return data.hasArchive || now - Date.parse(firstDay) >= (DAYS_SHOWN - 1) * DAY
        ? texts.no_problem_for({ days: DAYS_SHOWN })
        : texts.no_problem_since({ day: clock.date(firstDay) });
};

/** What the checks add to a post. */
const besidePost = (scene: Scene, post: Post, answer: Answer): string => {
    const { data, texts } = scene;

    if (typeof answer !== "object") {
        return answer === "silent" ? texts.cannot_check({ name: data.name }) : "";
    }

    const parts = joinParts(data.parts, answer);

    if (parts.every(({ state }) => state === "works")) {
        return texts.no_problem_found();
    }

    const bad = parts.filter((part) => isBad(part));

    // A post that names no parts is about the one that fails. When several do, nobody knows which.
    return besides(
        scene,
        parts,
        bad.filter(({ id }) => (bad.length === 1 && post.parts.length === 0) || post.parts.includes(id)),
    );
};

/** What an author wrote leads, then what the checks found. */
const fromPost = (scene: Scene, post: Post, answer: Answer): Said => {
    const { clock, texts } = scene;
    const [newest] = post.updates;
    const written = newest ? texts.written_at({ time: clock.moment(newest.at) }) : "";
    const isDown = post.weight === "outage" || (typeof answer === "object" && answer.parts.some(({ state }) => state === "down"));

    return {
        detail: [written, besidePost(scene, post, answer)].filter(Boolean).join(" "),
        isWritten: true,
        since: post.startsAt,
        text: newest?.text,
        title: asSentence(post.title),
        tone: isDown ? "down" : "slow",
    };
};

const fromPlan = ({ clock, texts }: Scene, work: Post): Said => {
    return {
        detail: work.endsAt === null ? texts.end_unknown() : texts.until({ time: clock.moment(work.endsAt) }),
        since: work.startsAt,
        text: work.updates[0]?.text,
        title: asSentence(texts.planned_now({ title: work.title })),
        tone: "planned",
    };
};

const fromStatus = (scene: Scene, status: PublicStatus): Said => {
    const { data, now, texts } = scene;
    const { name } = data;
    const parts = joinParts(data.parts, status);
    const unknown = inState(parts, "unknown");

    if (unknown.length === parts.length) {
        return { text: texts.cannot_check_hint(), title: texts.cannot_check({ name }), tone: "unknown" };
    }

    if (parts.some((part) => isBad(part))) {
        return fromChecks(scene, parts);
    }

    if (unknown.length > 0) {
        return { detail: texts.no_result({ parts: namesOf(unknown) }), title: texts.cannot_check_all(), tone: "unknown" };
    }

    const work = data.posts.map((post) => occurrenceAt(post, now)).find((post) => post.kind === "planned" && isPlannedAt(post, now));

    if (work) {
        return fromPlan(scene, work);
    }

    // The checker can know of work before this page does.
    const planned = inState(parts, "planned");

    return planned.length > 0
        ? { since: earliest(planned.map(({ since }) => since)), title: asSentence(texts.planned_now({ title: namesOf(planned) })), tone: "planned" }
        : { detail: historyOf(scene, parts), title: texts.works({ name }), tone: "works" };
};

export const say = (answer: Answer, scene: Scene): Said => {
    const { data, now, texts } = scene;
    const { name } = data;

    if (answer === "offline") {
        return { detail: texts.offline_hint(), title: texts.offline(), tone: "unknown" };
    }

    const problems = data.posts.filter((post) => isProblem(post) && !isOver(post, now));
    // The newest, but nothing newer hides an outage.
    const open = problems.find(({ weight }) => weight === "outage") ?? problems[0];

    if (open) {
        return fromPost(scene, open, answer);
    }

    if (answer === "new") {
        return { detail: texts.no_result_yet_hint(), title: texts.no_result_yet({ name }), tone: "unknown" };
    }

    if (answer === "asking") {
        // The name alone is never longer than the sentence that follows, so the page keeps its height.
        return { detail: texts.checking({ name }), title: `${name}…`, tone: "unknown" };
    }

    return answer === "silent" ? { text: texts.cannot_check_hint(), title: texts.cannot_check({ name }), tone: "unknown" } : fromStatus(scene, answer);
};
