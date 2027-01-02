/** What the page says and when it changes its mind. Pure: no clock, no network, no database. */

import type { PartConfig, Reading } from "./config.ts";
import { DAY, DAYS_SHOWN, MINUTE, SILENT_AFTER } from "./limits.ts";
import type { Planned } from "./planned.ts";
import { isPlannedAt, isSameWork, plannedFor } from "./planned.ts";

export interface Part {
    id: string;
    /** The last readings, oldest first. */
    recent: { at: number; reading: Reading }[];
    /** When `state` began: the first of the readings that changed it. */
    since: number;
    state: Reading | "unknown";
}

/** Where an incident's post is. The checker closes the issue whose number it knows, and no other. */
export type PostState = { issue: number; state: "done" | "open" } | { state: "none" | "wanted" };

/** From the first part that was down until all of them work again. Several parts at once are one incident. */
export interface Incident {
    endedAt: number | null;
    /** About hidden parts. They have an incident of their own, as a post must not name them. */
    isHidden?: true;
    /** What the webhook was told: "sent" that it is down, "done" that it is over. */
    message: "done" | "none" | "sent" | "wanted";
    parts: string[];
    post: PostState;
    startedAt: number;
}

/** Planned work that the webhook was told about, or is about to be. It is forgotten a minute after its end was told. */
export interface Work extends Planned {
    /** When it was found to be over. Null: it runs. */
    endedAt: number | null;
    /** What the webhook was told: "sent" that it runs, "done" that it is over. */
    message: "done" | "sent" | "wanted";
}

/** Parts that stayed slow, for the webhook only. From ten late minutes in a row until all of them are fast again. */
export interface Spell {
    endedAt: number | null;
    /** What the webhook was told: "sent" that they are slow, "done" that it is over. */
    message: "done" | "sent" | "wanted";
    parts: string[];
    startedAt: number;
}

/** Minutes of one UTC day. A day that is missing was not checked. */
export interface Day {
    checked: number;
    day: string;
    down: number;
    slow: number;
}

const CHANGE_AFTER = 3;
const POST_AFTER = 10;
/** One missed minute is forgiven. After more, what came before is no longer "in a row". */
const LONGEST_GAP = 2.5 * MINUTE;

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** The first day the page still shows. */
const firstDay = (now: number): string => dayOf(now - (DAYS_SHOWN - 1) * DAY);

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

export const isSameIncident = (one: Incident, other: Incident): boolean => one.startedAt === other.startedAt && one.isHidden === other.isHidden;

/** The incident after this minute: a new one, the open one, or the open one with its end. */
const trackIncident = (
    open: Incident | undefined,
    parts: Part[],
    { canPost, canTell, isHidden, now }: Pick<Minute, "canPost" | "canTell" | "now"> & { isHidden: boolean },
): Incident | undefined => {
    const down = parts.filter(({ state }) => state === "down");

    if (down.length === 0) {
        const own = parts.filter(({ id }) => open?.parts.includes(id));

        // A part that answers again, but late, does not work yet.
        if (!open || own.some(({ state }) => state !== "works")) {
            return open;
        }

        // Without any part left, they were taken out of the configuration.
        return { ...open, endedAt: own.length === 0 ? now : Math.max(open.startedAt, ...own.map(({ since }) => since)) };
    }

    const incident: Incident = open ?? {
        endedAt: null,
        message: canTell ? "wanted" : "none",
        parts: [],
        post: { state: "none" },
        startedAt: Math.min(...down.map(({ since }) => since)),
        ...(isHidden && { isHidden }),
    };

    return {
        ...incident,
        parts: [...new Set([...incident.parts, ...down.map(({ id }) => id)])],
        post: canPost && !isHidden && incident.post.state === "none" && down.some((part) => hasFailedLongEnough(part)) ? { state: "wanted" } : incident.post,
    };
};

/** Everything that is kept about a page, in one row: a run then costs two writes, and a visit one read. */
export interface PageState {
    /** When anything was checked last. */
    checkedAt: number | null;
    days: Record<string, Day[]>;
    /** The one that is not over, and those whose post or message is not finished. */
    incidents: Incident[];
    parts: Part[];
    /** The planned work that was last read. */
    planned: Planned[];
    /** The parts that reported themselves in the last minute's configuration. */
    reporting: string[];
    /** The parts that stayed slow, now or until the webhook heard that it is over. */
    slow: Spell[];
    /** The names of the suppliers that reported a problem of their own in this minute. */
    suppliers: string[];
    /** The planned work whose start or end the webhook has still to hear, or whose end it will. */
    work: Work[];
}

export const EMPTY_STATE: PageState = { checkedAt: null, days: {}, incidents: [], parts: [], planned: [], reporting: [], slow: [], suppliers: [], work: [] };

/** For an incident, for slow parts and for planned work. */
export const shouldTell = ({ endedAt, message }: Pick<Incident, "endedAt" | "message">): boolean =>
    message === "sent" ? endedAt !== null : message === "wanted";

/** As it is kept once the webhook took the message about it. */
export const afterTelling = <Entry extends Pick<Incident, "endedAt" | "message">>(entry: Entry): Entry => {
    return { ...entry, message: entry.endedAt === null ? "sent" : "done" };
};

export const shouldPost = ({ endedAt, post }: Incident): boolean => (post.state === "open" ? endedAt !== null : post.state === "wanted");

/** The work that runs now, and what the webhook was told of that is over. Work that was over before it heard of it is not worth a word. */
const trackWork = (before: Work[], planned: Planned[], now: number): Work[] => {
    const running = planned.filter((entry) => isPlannedAt(entry, now));
    const open = before.filter(({ message }) => message !== "done");
    const known = open.flatMap((work): Work[] => {
        const entry = running.find((one) => isSameWork(one, work));

        if (entry) {
            return [{ ...entry, endedAt: null, message: work.message }];
        }

        if (work.message === "wanted") {
            return [];
        }

        // Closed early, it left the list, and is over now. Otherwise it ended when it said it would.
        return [{ ...work, endedAt: work.endedAt ?? Math.min(now, work.endsAt === null ? now : Date.parse(work.endsAt)) }];
    });
    const begun = running
        .filter((entry) => open.every((work) => !isSameWork(entry, work)))
        .map((entry): Work => {
            return { ...entry, endedAt: null, message: "wanted" };
        });

    return [...known, ...begun];
};

/** Ten minutes in a row without a good answer, the last of them this one. */
const hasBeenSlowLongEnough = ({ recent, state }: Part, now: number): boolean =>
    state === "slow" && recent.length === POST_AFTER && recent.at(-1)?.at === now && recent.every(({ reading }) => reading !== "works");

/** The spells after this minute. An outage speaks for its parts, also while they answer late on the way back. */
const trackSlow = (before: Spell[], parts: Part[], running: Incident[], now: number): Spell[] => {
    const inOutage = new Set(running.filter(({ endedAt }) => endedAt === null).flatMap((incident) => incident.parts));
    const others = parts.filter(({ id }) => !inOutage.has(id));
    const lasting = others.filter((part) => hasBeenSlowLongEnough(part, now));
    const open = before.find(({ endedAt }) => endedAt === null);
    // Over, and still to be told.
    const over = before.filter(({ endedAt, message }) => endedAt !== null && message === "sent");
    const own = others.filter(({ id }) => open?.parts.includes(id));
    const ids = [...new Set([...own, ...lasting].map(({ id }) => id))];

    // Nothing was slow, or all that was went down or left the configuration.
    if (ids.length === 0) {
        return over;
    }

    if (!open) {
        return [...over, { endedAt: null, message: "wanted", parts: ids, startedAt: Math.min(...lasting.map(({ since }) => since)) }];
    }

    if (lasting.length > 0 || own.some(({ state }) => state !== "works")) {
        return [...over, { ...open, parts: ids }];
    }

    // Over before anyone heard of it is not worth a word.
    return open.message === "wanted" ? over : [...over, { ...open, endedAt: Math.max(open.startedAt, ...own.map(({ since }) => since)), parts: ids }];
};

const isUnfinished = (incident: Incident): boolean => incident.endedAt === null || shouldTell(incident) || shouldPost(incident);

const countDay = (days: Day[], state: Part["state"], now: number): Day[] => {
    const today = dayOf(now);
    const last = days.at(-1);
    const day = last?.day === today ? last : { checked: 0, day: today, down: 0, slow: 0 };
    const counted = { ...day, checked: day.checked + 1, down: day.down + Number(state === "down"), slow: day.slow + Number(state === "slow") };

    return [...days.filter((entry) => entry.day !== today && entry.day >= firstDay(now)), counted];
};

export interface Minute {
    /** There is a GitHub App. */
    canPost: boolean;
    /** There is a webhook. */
    canTell: boolean;
    /** It asks about parts that stay slow as well. */
    canTellSlow?: boolean;
    /** It asks about planned work as well. */
    canTellWork?: boolean;
    /** For the first word of a part that reports itself: the checker runs, although it has nothing to tell yet. */
    isWaiting?: boolean;
    now: number;
    planned: Planned[];
    readings: Record<string, Reading | undefined>;
    reporting?: string[];
    suppliers?: string[];
}

/** One minute for a whole page. What is planned is no failure, so a part keeps its state while work on it lasts. Parts that left the configuration leave the state. */
export const nextState = (
    state: PageState,
    configs: Pick<PartConfig, "hidden" | "id">[],
    { canPost, canTell, canTellSlow = false, canTellWork = false, isWaiting = false, now, planned, readings, reporting = [], suppliers = [] }: Minute,
): PageState => {
    const before = configs.map(({ id }) => state.parts.find((part) => part.id === id) ?? newPart(id));
    const parts = before.map((part) => (plannedFor(planned, part.id, now) ? part : advance(part, readings[part.id], now)));
    // A webhook that was taken out of the configuration is told nothing, also not when it comes back.
    const known = canTell
        ? state.incidents
        : state.incidents.map((entry): Incident => {
              return { ...entry, message: "none" };
          });
    const hidden = new Set(configs.filter((config) => config.hidden).map(({ id }) => id));
    const running = [false, true].flatMap(
        (isHidden) =>
            trackIncident(
                known.find((incident) => incident.endedAt === null && (incident.isHidden ?? false) === isHidden),
                parts.filter(({ id }) => hidden.has(id) === isHidden),
                { canPost, canTell, isHidden, now },
            ) ?? [],
    );

    return {
        // A hidden part does not count: a fresh time beside parts that are all unknown would show that there is one.
        checkedAt: isWaiting || configs.some(({ hidden: isHidden, id }) => !isHidden && readings[id] !== undefined) ? now : state.checkedAt,
        days: Object.fromEntries(
            parts.map((part) => {
                const days = state.days[part.id] ?? [];

                if (readings[part.id] === undefined || part.state === "unknown") {
                    return [part.id, days];
                }

                return [part.id, countDay(days, plannedFor(planned, part.id, now) ? "works" : part.state, now)];
            }),
        ),
        incidents: [...known.filter(({ endedAt }) => endedAt !== null), ...running].filter((entry) => isUnfinished(entry)),
        parts,
        planned,
        reporting,
        slow: canTellSlow ? trackSlow(state.slow, parts, running, now) : [],
        suppliers,
        work: canTellWork ? trackWork(state.work, planned, now) : [],
    };
};

/** What everyone may know about a part. */
export type PublicState = Part["state"] | "planned";

const FROM_BAD_TO_GOOD: PublicState[] = ["down", "slow", "unknown", "planned", "works"];

/** Several parts are as bad as the worst of them. */
export const worstOf = (states: PublicState[]): PublicState => FROM_BAD_TO_GOOD.find((state) => states.includes(state)) ?? "unknown";

export interface PublicPart {
    /** Oldest first. A day that is missing was not checked. */
    days: Day[];
    id: string;
    name: string;
    /** When this state began. Null: unknown. */
    since: string | null;
    state: PublicState;
}

/** A service the product stands on, that says itself that it has a problem. */
export interface PublicSupplier {
    home: string;
    name: string;
}

/** The checker's answer. Others build on it: fields are added, never changed or taken away (README, "For your own programs"). */
export interface PublicStatus {
    /** When anything was checked last. */
    checkedAt: string | null;
    parts: PublicPart[];
    /** The worst of its parts. */
    state: PublicState;
    /** Only while a part is in trouble that needs them. */
    suppliers: PublicSupplier[];
}

/** What the checker answers. Everyone can read it: state words, times and minutes, never an address, a status code or an error text. */
export const publicStatus = (names: { id: string; name: string }[], state: PageState, now: number): Omit<PublicStatus, "suppliers"> => {
    const parts = names.map(({ id, name }): PublicPart => {
        const part = state.parts.find((entry) => entry.id === id) ?? newPart(id);
        const isKnown = part.state !== "unknown" && now - (part.recent.at(-1)?.at ?? 0) <= SILENT_AFTER;

        const work = plannedFor(state.planned, id, now);

        if (work) {
            return { days: state.days[id] ?? [], id, name, since: work.startsAt, state: "planned" };
        }

        return {
            days: state.days[id] ?? [],
            id,
            name,
            since: isKnown ? new Date(part.since).toISOString() : null,
            state: isKnown ? part.state : "unknown",
        };
    });

    return {
        checkedAt: state.checkedAt === null ? null : new Date(state.checkedAt).toISOString(),
        parts,
        state: worstOf(parts.map((part) => part.state)),
    };
};
