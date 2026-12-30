/** Every word the page and the automatic posts say. */

const units = (language: string, minutes: number): string => {
    const amount = (value: number, unit: string): string =>
        new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" })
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

const en = {
    archive: "All earlier posts",
    archiveTitle: "Everything that happened",
    back: "Back to the status",
    barDay: (day: string, state: "down" | "slow", duration: string) => `${state} on ${day} for ${duration}`,
    barLabel: (part: string, days: number) => `${part}: no problem on the ${String(days)} days that were checked`,
    cannotCheck: (name: string) => `We cannot check ${name} right now.`,
    cannotCheckAll: "We cannot check every part right now.",
    cannotCheckHint: "This often means a large outage.",
    checked: "Checked every minute.",
    checking: (name: string) => `Checking ${name}…`,
    colouredDay: "A coloured day had a problem",
    daysAgo: (days: number) => `${String(days)} days ago`,
    duration: (minutes: number) => units("en", minutes),
    elseWorks: "All else works.",
    endUnknown: "The end is not known yet.",
    feed: "Follow the feed",
    feedShort: "Feed",
    foundByChecks: "Our checks found this. Nobody has written about it yet.",
    happened: "What happened",
    isDown: (name: string) => `${name} does not work.`,
    lastCheck: "Last check",
    lastProblem: (day: string, duration: string) => `Last problem: ${day}, ${duration}.`,
    noProblemFound: "Our checks find no problem right now.",
    noProblemSince: (day: string) => `No problem since we started to check on ${day}.`,
    noResult: (parts: string) => `No result for: ${parts}.`,
    noScript: "This page needs JavaScript to show how things are right now. The posts below are up to date.",
    nothingYet: "Nothing so far.",
    offline: "You seem to be offline.",
    offlineHint: "This page cannot reach anything from here.",
    open: (name: string) => `Open ${name}`,
    partDown: (part: string) => `${part}: not working`,
    partSlow: (part: string) => `${part}: slow`,
    planned: "What is planned",
    plannedNow: (title: string) => `Planned work: ${title}`,
    post: {
        body: (since: string, parts: string) => `Our checks have failed since ${since}: ${parts}.\n\nThis post opened by itself.`,
        end: (since: string, duration: string) => `It works again since ${since}, after ${duration}.`,
        one: (part: string) => `Problem with: ${part}`,
        several: (name: string) => `Several parts of ${name} do not work`,
    },
    severalDown: (name: string) => `Several parts of ${name} do not work.`,
    severalSlow: (name: string) => `Several parts of ${name} are slow.`,
    since: "Since",
    startedToday: "Today",
    states: { down: "Down", planned: "Planned work", slow: "Slow", unknown: "Unknown", works: "Works" },
    status: "Status",
    stillOpen: "still open",
    to: "to",
    until: "Until",
    works: (name: string) => `${name} works.`,
    writtenAt: "Written at",
};

export type Texts = typeof en;

const de: Texts = {
    archive: "Alle früheren Meldungen",
    archiveTitle: "Alles, was war",
    back: "Zurück zum Status",
    barDay: (day, state, duration) => `am ${day} ${duration} ${state === "down" ? "ausgefallen" : "langsam"}`,
    barLabel: (part, days) => `${part}: kein Problem an den ${String(days)} geprüften Tagen`,
    cannotCheck: (name) => `Wir können ${name} gerade nicht prüfen.`,
    cannotCheckAll: "Wir können gerade nicht alles prüfen.",
    cannotCheckHint: "Das ist oft ein Zeichen für einen großen Ausfall.",
    checked: "Jede Minute geprüft.",
    checking: (name) => `${name} wird geprüft …`,
    colouredDay: "An einem farbigen Tag gab es ein Problem",
    daysAgo: (days) => `Vor ${String(days)} Tagen`,
    duration: (minutes) => units("de", minutes),
    elseWorks: "Alles andere funktioniert.",
    endUnknown: "Das Ende steht noch nicht fest.",
    feed: "Feed abonnieren",
    feedShort: "Feed",
    foundByChecks: "Das haben unsere Prüfungen gefunden. Noch hat niemand etwas dazu geschrieben.",
    happened: "Was war",
    isDown: (name) => `${name} funktioniert nicht.`,
    lastCheck: "Letzte Prüfung",
    lastProblem: (day, duration) => `Letztes Problem: ${day}, ${duration}.`,
    noProblemFound: "Unsere Prüfungen finden gerade kein Problem.",
    noProblemSince: (day) => `Kein Problem, seit wir am ${day} mit dem Prüfen begonnen haben.`,
    noResult: (parts) => `Kein Ergebnis für: ${parts}.`,
    noScript: "Diese Seite braucht JavaScript, um den Stand von jetzt zu zeigen. Die Meldungen unten sind aktuell.",
    nothingYet: "Bisher nichts.",
    offline: "Du scheinst offline zu sein.",
    offlineHint: "Diese Seite erreicht von hier aus nichts.",
    open: (name) => `${name} öffnen`,
    partDown: (part) => `${part}: ausgefallen`,
    partSlow: (part) => `${part}: langsam`,
    planned: "Was geplant ist",
    plannedNow: (title) => `Geplante Arbeiten: ${title}`,
    post: {
        body: (since, parts) => `Unsere Prüfungen schlagen seit ${since} fehl: ${parts}.\n\nDiese Meldung ist von selbst entstanden.`,
        end: (since, duration) => `Seit ${since} geht es wieder, nach ${duration}.`,
        one: (part) => `Problem mit: ${part}`,
        several: (name) => `Mehrere Teile von ${name} funktionieren nicht`,
    },
    severalDown: (name) => `Mehrere Teile von ${name} funktionieren nicht.`,
    severalSlow: (name) => `Mehrere Teile von ${name} sind langsam.`,
    since: "Seit",
    startedToday: "Heute",
    states: { down: "Ausgefallen", planned: "Geplante Arbeiten", slow: "Langsam", unknown: "Unbekannt", works: "Funktioniert" },
    status: "Status",
    stillOpen: "noch offen",
    to: "bis",
    until: "Bis",
    works: (name) => `${name} funktioniert.`,
    writtenAt: "Geschrieben um",
};

export const TEXTS = { de, en };

export type Language = keyof typeof TEXTS;
