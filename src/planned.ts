import { DAY } from "./limits.ts";
import { fromWall, toWall } from "./zone.ts";

/** Work that comes round again at the same time of day. */
export interface Repeats {
    every: "day" | "month" | "week";
    /** The first start, from which all others are counted. */
    from: string;
    /** The zone whose clocks it keeps to, also when they change. */
    zone: string;
}

/** The shortest time from one start to the next, but for the hour of a clock change. */
export const APART: Record<Repeats["every"], number> = { day: DAY, month: 28 * DAY, week: 7 * DAY };

/** Planned work, as the page's build publishes it (`planned.json`) and the checker reads it each minute. */
export interface Planned {
    /** Null: not known yet. */
    endsAt: string | null;
    /** The post's number and title, for a message about the work. A page that an older version built says neither. */
    number?: number;
    /** Ids. Empty: all of them. */
    parts: string[];
    /** Then `startsAt` and `endsAt` are of one time it runs, the next one when the page was built. */
    repeats?: Repeats;
    startsAt: string;
    title?: string;
}

type Times = Pick<Planned, "endsAt" | "repeats" | "startsAt">;

/** When it starts the time after the first `count`. */
const startOf = ({ every, from, zone }: Repeats, count: number): number => {
    const wall = new Date(toWall(Date.parse(from), zone));

    if (every === "month") {
        wall.setUTCMonth(wall.getUTCMonth() + count);
    } else {
        wall.setUTCDate(wall.getUTCDate() + count * (every === "week" ? 7 : 1));
    }

    return fromWall(wall.getTime(), zone);
};

/** Which time runs at `time`, or comes next. The first is 0. */
const countAt = (repeats: Repeats, lasts: number, time: number): number => {
    // Never past the right one: no month is longer than 31 days.
    const longest = repeats.every === "month" ? 31 * DAY : APART[repeats.every];
    let count = Math.max(0, Math.floor((time - Date.parse(repeats.from)) / longest) - 1);

    while (startOf(repeats, count) + lasts <= time) {
        count += 1;
    }

    return count;
};

const timesOf = (repeats: Repeats, lasts: number, count: number): { endsAt: string; startsAt: string } => {
    const start = startOf(repeats, count);

    return { endsAt: new Date(start + lasts).toISOString(), startsAt: new Date(start).toISOString() };
};

/** Work that repeats, as it is at `time`: with the times of the run that is on then, or of the next one. Other work stays as it is. */
export const occurrenceAt = <Work extends Times>(work: Work, time: number): Work => {
    const { endsAt, repeats, startsAt } = work;

    if (!repeats || endsAt === null) {
        return work;
    }

    const lasts = Date.parse(endsAt) - Date.parse(startsAt);

    return { ...work, ...timesOf(repeats, lasts, countAt(repeats, lasts, time)) };
};

/** The last time it started, at or before `time`. Undefined: it never did. */
export const lastStartedBy = (
    { endsAt, repeats, startsAt }: { endsAt: string; repeats: Repeats; startsAt: string },
    time: number,
): { endsAt: string; startsAt: string } | undefined => {
    const lasts = Date.parse(endsAt) - Date.parse(startsAt);
    const next = countAt(repeats, lasts, time);
    const count = startOf(repeats, next) <= time ? next : next - 1;

    return count < 0 ? undefined : timesOf(repeats, lasts, count);
};

/** The same work in two readings of the list. Without a number in both, its start and its parts have to do. */
export const isSameWork = (one: Planned, other: Planned): boolean =>
    one.number === undefined || other.number === undefined
        ? one.startsAt === other.startsAt && one.parts.join(",") === other.parts.join(",")
        : one.number === other.number;

export const isPlannedAt = ({ endsAt, startsAt }: Pick<Planned, "endsAt" | "startsAt">, now: number): boolean =>
    Date.parse(startsAt) <= now && (endsAt === null || now < Date.parse(endsAt));

/** The planned work a part is in now. */
export const plannedFor = (planned: Planned[], part: string, now: number): Planned | undefined =>
    planned.map((entry) => occurrenceAt(entry, now)).find((entry) => isPlannedAt(entry, now) && (entry.parts.length === 0 || entry.parts.includes(part)));

const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** A zone nobody knows would stop every minute where its clocks are asked for. */
const isRepeats = ({ every, from, zone }: Partial<Repeats>): boolean => {
    try {
        new Intl.DateTimeFormat("en", { timeZone: zone }).format();
    } catch {
        return false;
    }

    return every !== undefined && Object.hasOwn(APART, every) && isTime(from) && zone !== undefined;
};

/** Reads `planned.json`. Anything else than a list of planned work is refused, so the last known one stays. */
export const readPlanned = (body: unknown): Planned[] => {
    if (!Array.isArray(body)) {
        throw new TypeError("planned.json is not a list");
    }

    return (body as Partial<Planned>[]).map(({ endsAt = null, number, parts, repeats, startsAt, title }) => {
        if (!isTime(startsAt) || (endsAt !== null && !isTime(endsAt)) || !Array.isArray(parts) || (repeats && !isRepeats(repeats))) {
            throw new TypeError("planned.json holds an entry without a start or parts");
        }

        return {
            endsAt,
            parts: parts.map(String),
            startsAt,
            ...(typeof number === "number" && { number }),
            ...(repeats && { repeats }),
            ...(typeof title === "string" && { title }),
        };
    });
};
