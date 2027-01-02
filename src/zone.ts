/** The clocks of a time zone. A "wall time" is what they show, written as if it were UTC. */

/** How far a zone's clocks are ahead at a moment. */
const offsetOf = (time: number, timeZone: string): number => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", { day: "numeric", hour: "numeric", hourCycle: "h23", minute: "numeric", month: "numeric", timeZone, year: "numeric" })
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
