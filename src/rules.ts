/** What the page says and when it changes its mind. Pure: no clock, no network, no database. */

import type { Reading } from "./config.ts";

export interface Part {
    id: string;
    /** The last readings, oldest first. */
    recent: { at: number; reading: Reading }[];
    /** When `state` began: the first of the readings that changed it. */
    since: number;
    state: Reading | "unknown";
}

/** A time in which at least one part was down. Several parts at once are one incident. */
export interface Incident {
    endedAt: number | null;
    /** The number of the post this checker opened. It closes that one and no other. */
    issue: number | null;
    parts: string[];
    post: "done" | "none" | "open" | "wanted";
    startedAt: number;
}

/** Minutes of one UTC day. A day that is missing was not checked. */
export interface Day {
    checked: number;
    day: string;
    down: number;
    slow: number;
}

const MINUTE = 60_000;
const CHANGE_AFTER = 3;
const POST_AFTER = 10;
/** One missed minute is forgiven. After more, what came before is no longer "in a row". */
const LONGEST_GAP = 2.5 * MINUTE;
/** Without a check for this long, nobody knows the state. */
const SILENT_AFTER = 10 * MINUTE;

const DAYS_SHOWN = 90;

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** The first day the page still shows. */
const firstDay = (now: number): string => dayOf(now - (DAYS_SHOWN - 1) * 24 * 60 * MINUTE);

const newPart = (id: string): Part => {
    return { id, recent: [], since: 0, state: "unknown" };
};

const settle = (state: Part["state"], readings: Reading[]): Part["state"] => {
    if (readings.length < CHANGE_AFTER) {
        return state;
    }

    if (readings.every((reading) => reading === "down")) {
        return "down";
    }

    if (readings.every((reading) => reading === "works")) {
        return "works";
    }

    // Mixed. It leaves "works" when no reading was good, and leaves "down" when it answered each time.
    const leaves = state === "down" ? "down" : "works";

    return readings.includes(leaves) ? state : "slow";
};

/** One more minute. Without a reading the checker itself failed, which says nothing about the part. */
export const advance = (part: Part, reading: Reading | undefined, now: number): Part => {
    if (reading === undefined) {
        return part;
    }

    const last = part.recent.at(-1);
    const row = last && now - last.at <= LONGEST_GAP ? part.recent : [];
    const recent = [...row, { at: now, reading }].slice(-POST_AFTER);
    const window = recent.slice(-CHANGE_AFTER);
    const state = settle(
        part.state,
        window.map((entry) => entry.reading),
    );

    return { ...part, recent, since: state === part.state ? part.since : (window[0]?.at ?? now), state };
};

const hasFailedLongEnough = ({ recent }: Part): boolean => recent.length === POST_AFTER && recent.every(({ reading }) => reading === "down");

/** The incident after this minute: a new one, the open one, or the open one with its end. */
const trackIncident = (open: Incident | undefined, before: Part[], after: Part[], canPost: boolean): Incident | undefined => {
    const down = after.filter(({ state }) => state === "down");

    if (down.length === 0) {
        const recovering = new Set(before.filter(({ state }) => state === "down").map(({ id }) => id));

        return open && { ...open, endedAt: Math.max(open.startedAt, ...after.filter(({ id }) => recovering.has(id)).map(({ since }) => since)) };
    }

    const incident: Incident = open ?? { endedAt: null, issue: null, parts: [], post: "none", startedAt: Math.min(...down.map(({ since }) => since)) };

    return {
        ...incident,
        parts: [...new Set([...incident.parts, ...down.map(({ id }) => id)])],
        post: canPost && incident.post === "none" && down.some((part) => hasFailedLongEnough(part)) ? "wanted" : incident.post,
    };
};

/** Everything that is kept about a page, in one row: a run then costs two writes, and a visit one read. */
export interface PageState {
    days: Record<string, Day[]>;
    /** The one that is not over, and those whose post is not finished. */
    incidents: Incident[];
    parts: Part[];
}

export const EMPTY_STATE: PageState = { days: {}, incidents: [], parts: [] };

export const isUnfinished = ({ endedAt, post }: Incident): boolean => endedAt === null || post === "open" || post === "wanted";

const countDay = (days: Day[], state: Part["state"], now: number): Day[] => {
    const today = dayOf(now);
    const last = days.at(-1);
    const day = last?.day === today ? last : { checked: 0, day: today, down: 0, slow: 0 };
    const counted = { ...day, checked: day.checked + 1, down: day.down + Number(state === "down"), slow: day.slow + Number(state === "slow") };

    return [...days.filter((entry) => entry.day !== today && entry.day >= firstDay(now)), counted];
};

/** One minute for a whole page. Parts that left the configuration leave the state. */
export const nextState = (state: PageState, ids: string[], readings: Record<string, Reading | undefined>, now: number, canPost: boolean): PageState => {
    const before = ids.map((id) => state.parts.find((part) => part.id === id) ?? newPart(id));
    const parts = before.map((part) => advance(part, readings[part.id], now));
    const incident = trackIncident(
        state.incidents.find(({ endedAt }) => endedAt === null),
        before,
        parts,
        canPost,
    );

    return {
        days: Object.fromEntries(
            parts.map((part) => {
                const days = state.days[part.id] ?? [];

                return [part.id, readings[part.id] === undefined || part.state === "unknown" ? days : countDay(days, part.state, now)];
            }),
        ),
        incidents: [...state.incidents.filter(({ endedAt }) => endedAt !== null), ...(incident ? [incident] : [])].filter((entry) => isUnfinished(entry)),
        parts,
    };
};

export interface PublicStatus {
    /** When anything was checked last. */
    checkedAt: string | null;
    parts: { days: Day[]; id: string; name: string; since: string | null; state: Part["state"] }[];
}

/** What the checker answers. Everyone can read it: state words, times and minutes, never an address, a status code or an error text. */
export const publicStatus = (names: { id: string; name: string }[], state: PageState, now: number): PublicStatus => {
    const checks = state.parts.flatMap(({ recent }) => recent.at(-1)?.at ?? []);

    return {
        checkedAt: checks.length === 0 ? null : new Date(Math.max(...checks)).toISOString(),
        parts: names.map(({ id, name }) => {
            const part = state.parts.find((entry) => entry.id === id) ?? newPart(id);
            const isKnown = part.state !== "unknown" && now - (part.recent.at(-1)?.at ?? 0) <= SILENT_AFTER;

            return {
                days: state.days[id] ?? [],
                id,
                name,
                since: isKnown ? new Date(part.since).toISOString() : null,
                state: isKnown ? part.state : "unknown",
            };
        }),
    };
};
