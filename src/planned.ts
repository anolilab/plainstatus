/** Planned work, as the page's build publishes it (`planned.json`) and the checker reads it each minute. */
export interface Planned {
    /** Null: not known yet. */
    endsAt: string | null;
    /** The post's number and title, for a message about the work. A page that an older version built says neither. */
    number?: number;
    /** Ids. Empty: all of them. */
    parts: string[];
    startsAt: string;
    title?: string;
}

/** The same work in two readings of the list. Without a number in both, its start and its parts have to do. */
export const isSameWork = (one: Planned, other: Planned): boolean =>
    one.number === undefined || other.number === undefined
        ? one.startsAt === other.startsAt && one.parts.join(",") === other.parts.join(",")
        : one.number === other.number;

export const isPlannedAt = ({ endsAt, startsAt }: Pick<Planned, "endsAt" | "startsAt">, now: number): boolean =>
    Date.parse(startsAt) <= now && (endsAt === null || now < Date.parse(endsAt));

/** The planned work a part is in now. */
export const plannedFor = (planned: Planned[], part: string, now: number): Planned | undefined =>
    planned.find((entry) => isPlannedAt(entry, now) && (entry.parts.length === 0 || entry.parts.includes(part)));

const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** Reads `planned.json`. Anything else than a list of planned work is refused, so the last known one stays. */
export const readPlanned = (body: unknown): Planned[] => {
    if (!Array.isArray(body)) {
        throw new TypeError("planned.json is not a list");
    }

    return (body as Partial<Planned>[]).map(({ endsAt = null, number, parts, startsAt, title }) => {
        if (!isTime(startsAt) || (endsAt !== null && !isTime(endsAt)) || !Array.isArray(parts)) {
            throw new TypeError("planned.json holds an entry without a start or parts");
        }

        return { endsAt, parts: parts.map(String), startsAt, ...(typeof number === "number" && { number }), ...(typeof title === "string" && { title }) };
    });
};
