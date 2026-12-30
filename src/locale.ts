/** Numbers and times in a language. The words are in `messages`. */

/** The day before the month, and 24 hours. */
export const localeOf = (language: string): string => (language === "en" ? "en-GB" : language);

/** How long something lasted, in the language's own words: "2 days 3 hours". */
export const durationIn = (language: string, minutes: number): string => {
    const amount = (value: number, unit: string): string =>
        new Intl.NumberFormat(localeOf(language), { style: "unit", unit, unitDisplay: "long" })
            .format(value)
            // A number stays with its word.
            .replaceAll(" ", "\u{A0}");
    const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
    const parts = [
        ...(days > 0 ? [amount(days, "day")] : []),
        ...(hours > 0 ? [amount(hours, "hour")] : []),
        // Nobody needs the minutes of a problem of several days.
        ...(minutes === 0 || (days === 0 && rest > 0) ? [amount(rest, "minute")] : []),
    ];

    return parts.join(" ");
};
