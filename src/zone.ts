/** The clocks of a time zone. A "wall time" is what they show, written as if it were UTC. */

/** One for each zone: making one costs far more than asking it, and a visit has 10 milliseconds. */
const formats = new Map<string, Intl.DateTimeFormat>();

const formatOf = (timeZone: string): Intl.DateTimeFormat => {
    const format =
        formats.get(timeZone) ??
        new Intl.DateTimeFormat("en-US", { day: "numeric", hour: "numeric", hourCycle: "h23", minute: "numeric", month: "numeric", timeZone, year: "numeric" });

    formats.set(timeZone, format);

    return format;
};

export const isTimeZone = (value: string): boolean => {
    try {
        new Intl.DateTimeFormat("en", { timeZone: value }).format();

        return true;
    } catch {
        return false;
    }
};

/** How far a zone's clocks are ahead at a moment. */
const offsetOf = (time: number, timeZone: string): number => {
    const parts = Object.fromEntries(
        formatOf(timeZone)
            .formatToParts(time)
            .map(({ type, value }) => [type, Number(value)]),
    );

    return Date.UTC(parts["year"] ?? 0, (parts["month"] ?? 1) - 1, parts["day"], parts["hour"], parts["minute"]) - Math.floor(time / 60_000) * 60_000;
};

export const toWall = (time: number, timeZone: string): number => time + offsetOf(time, timeZone);

export const fromWall = (wall: number, timeZone: string): number => {
    // Twice, as the first guess can lie on the other side of a change of the clocks.
    const guess = wall - offsetOf(wall, timeZone);

    return wall - offsetOf(guess, timeZone);
};
