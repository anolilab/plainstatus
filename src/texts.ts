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
    about: (name: string) => `Whether ${name} works right now, what happened and what is planned.`,
    archive: "All earlier posts",
    archiveTitle: "Everything that happened",
    back: "Back to the status",
    barLabel: (part: string, days: number) => `${part}: no problem on the ${String(days)} days that were checked`,
    cannotCheck: (name: string) => `We cannot check ${name} right now.`,
    cannotCheckAll: "We cannot check every part right now.",
    cannotCheckHint: "This often means a large outage.",
    checked: "Checked every minute.",
    checking: (name: string) => `Checking ${name}…`,
    colouredDay: "A coloured day had a problem",
    contact: "Something does not work for you? Tell us.",
    copied: "Copied",
    copy: "Copy",
    daysAgo: (days: number) => `${String(days)} days ago`,
    duration: (minutes: number) => units("en", minutes),
    elseWorks: "All else works.",
    endUnknown: "The end is not known yet.",
    feed: "Follow the feed",
    feedHow: "Put this address into a feed reader. It tells you about every problem and all planned work.",
    feedOpen: "Open the feed itself",
    feedShort: "Feed",
    feedSlack: "In Slack, write this in a channel:",
    foundByChecks: "Our checks found this. Nobody has written about it yet.",
    happened: "What happened",
    howAnswer:
        "We ask each part once a minute. One failed check changes nothing: a part is down after three failed minutes in a row, and works again after three good ones. A short problem, or one that only a few people have, does not show here. When we cannot check, this page says so.",
    howQuestion: "How do we check?",
    isDown: (name: string) => `${name} does not work.`,
    lastCheck: "Last check",
    lastProblem: (day: string, duration: string) => `Last problem: ${day}, ${duration}.`,
    message: {
        down: (name: string, title: string, since: string) => `${name}: ${title}. Since ${since}.`,
        over: (name: string, title: string, since: string, duration: string) => `${name} works again since ${since}, after ${duration}. It was: ${title}.`,
    },
    noProblem: "No problem",
    noProblemFound: "Our checks find no problem right now.",
    noProblemSince: (day: string) => `No problem since we started to check on ${day}.`,
    noResult: (parts: string) => `No result for: ${parts}.`,
    noScript: "This page needs JavaScript to show how things are right now. The posts below are up to date.",
    notChecked: "Not checked",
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
    poweredBy: "Powered by",
    severalDown: (name: string) => `Several parts of ${name} do not work.`,
    severalSlow: (name: string) => `Several parts of ${name} are slow.`,
    since: "Since",
    someOf: (count: number, all: number, state: string) => `${state}: ${String(count)} of ${String(all)}`,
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
    about: (name) => `Ob ${name} gerade funktioniert, was war und was geplant ist.`,
    archive: "Alle früheren Meldungen",
    archiveTitle: "Alles, was war",
    back: "Zurück zum Status",
    barLabel: (part, days) => `${part}: kein Problem an den ${String(days)} geprüften Tagen`,
    cannotCheck: (name) => `Wir können ${name} gerade nicht prüfen.`,
    cannotCheckAll: "Wir können gerade nicht alles prüfen.",
    cannotCheckHint: "Das ist oft ein Zeichen für einen großen Ausfall.",
    checked: "Jede Minute geprüft.",
    checking: (name) => `${name} wird geprüft …`,
    colouredDay: "An einem farbigen Tag gab es ein Problem",
    contact: "Bei dir funktioniert etwas nicht? Sag es uns.",
    copied: "Kopiert",
    copy: "Kopieren",
    daysAgo: (days) => `Vor ${String(days)} Tagen`,
    duration: (minutes) => units("de", minutes),
    elseWorks: "Alles andere funktioniert.",
    endUnknown: "Das Ende steht noch nicht fest.",
    feed: "Feed abonnieren",
    feedHow: "Gib diese Adresse in einen Feed-Reader ein. Er meldet dir jedes Problem und alle geplanten Arbeiten.",
    feedOpen: "Den Feed selbst öffnen",
    feedShort: "Feed",
    feedSlack: "In Slack schreibst du das in einen Kanal:",
    foundByChecks: "Das haben unsere Prüfungen gefunden. Noch hat niemand etwas dazu geschrieben.",
    happened: "Was war",
    howAnswer:
        "Wir fragen jeden Teil einmal in der Minute ab. Eine fehlgeschlagene Prüfung ändert nichts: Ein Teil gilt nach drei schlechten Minuten hintereinander als ausgefallen und nach drei guten wieder als in Ordnung. Ein kurzes Problem oder eines, das nur wenige haben, steht hier nicht. Wenn wir nicht prüfen können, sagt diese Seite das.",
    howQuestion: "Wie prüfen wir?",
    isDown: (name) => `${name} funktioniert nicht.`,
    lastCheck: "Letzte Prüfung",
    lastProblem: (day, duration) => `Letztes Problem: ${day}, ${duration}.`,
    message: {
        down: (name, title, since) => `${name}: ${title}. Seit ${since}.`,
        over: (name, title, since, duration) => `${name} funktioniert wieder seit ${since}, nach ${duration}. Es war: ${title}.`,
    },
    noProblem: "Kein Problem",
    noProblemFound: "Unsere Prüfungen finden gerade kein Problem.",
    noProblemSince: (day) => `Kein Problem, seit wir am ${day} mit dem Prüfen begonnen haben.`,
    noResult: (parts) => `Kein Ergebnis für: ${parts}.`,
    noScript: "Diese Seite braucht JavaScript, um den Stand von jetzt zu zeigen. Die Meldungen unten sind aktuell.",
    notChecked: "Nicht geprüft",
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
    poweredBy: "Läuft mit",
    severalDown: (name) => `Mehrere Teile von ${name} funktionieren nicht.`,
    severalSlow: (name) => `Mehrere Teile von ${name} sind langsam.`,
    since: "Seit",
    someOf: (count, all, state) => `${state}: ${String(count)} von ${String(all)}`,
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
