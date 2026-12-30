/** Times in the page's language and on one zone's clocks: the page's own while it is built, then the visitor's. */
import { durationIn, localeOf } from "../src/locale.ts";

export interface Clock {
    /** The checker's days are days in UTC, wherever the visitor is. */
    date: (day: string) => string;
    /** "12 December", with the year when it is another one. */
    day: (time: string) => string;
    /** "2 days 3 hours". */
    duration: (minutes: number) => string;
    /** Everything there is to say about a moment, with the visitor's zone and UTC. */
    full: (time: string) => string;
    /** "14:31", or with its day when that is not today. */
    moment: (time: string) => string;
    /** "from 3 January at 06:00 to 07:00" needs this: the time alone. */
    time: (time: string) => string;
    /** What the zone is called at a moment, as it changes in summer. */
    zone: (time: string) => string;
}

export const createClock = (language: string, timeZone: string, now: number): Clock => {
    const locale = localeOf(language);
    const format = (options: Intl.DateTimeFormatOptions) => {
        const formatter = new Intl.DateTimeFormat(locale, { timeZone, ...options });

        return (time: number | string): string => formatter.format(new Date(time));
    };
    const year = format({ year: "numeric" });
    const dayOfYear = format({ day: "numeric", month: "long" });
    const dayWithYear = format({ day: "numeric", month: "long", year: "numeric" });
    const time = format({ hour: "2-digit", minute: "2-digit" });
    const day = (moment: string): string => (year(moment) === year(now) ? dayOfYear(moment) : dayWithYear(moment));

    const full = format({ dateStyle: "long", timeStyle: "long" });
    const utc = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });

    const zone = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" });
    const isThisYear = (date: string): boolean => date.slice(0, 4) === new Date(now).toISOString().slice(0, 4);

    return {
        date: (date) =>
            new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC", ...(!isThisYear(date) && { year: "numeric" }) }).format(
                new Date(date),
            ),
        day,
        duration: (minutes) => durationIn(language, minutes),
        full: (moment) => `${full(moment)} (${utc.format(new Date(moment))} UTC)`,
        moment: (moment) => (dayWithYear(moment) === dayWithYear(now) ? time(moment) : `${day(moment)}, ${time(moment)}`),
        time,
        zone: (moment) => zone.formatToParts(new Date(moment)).find(({ type }) => type === "timeZoneName")?.value ?? timeZone,
    };
};
