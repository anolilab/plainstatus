/** Tells the owner, in a chat or anywhere else, that something went down and that it is over. And, if asked, about slow parts and planned work. */
import type { Io } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";
import type { ResolvedPage, Webhook } from "./config.ts";
import { shownParts } from "./config.ts";
import { durationOf, isOver, partsOf, readableTime, titleOf } from "./incident-text.ts";
import type { Incident, PageState, Spell, Work } from "./rules.ts";
import { afterTelling, shouldTell } from "./rules.ts";
import { TEXTS } from "./texts.ts";

const TIMEOUT_MS = 5000;
const JSON_TYPE = "application/json";

const wordsOfIncident = (page: ResolvedPage, incident: Incident): string => {
    const texts = TEXTS[page.language];
    const { name } = page;

    if (!isOver(incident)) {
        return texts.message_down({ name, since: readableTime(page, incident.startedAt), title: titleOf(page, incident) });
    }

    const since = readableTime(page, incident.endedAt);

    return partsOf(page, incident).length === 0
        ? texts.message_gone({ name, since })
        : texts.message_over({ duration: durationOf(page, incident), name, since, title: titleOf(page, incident) });
};

/** What one message says: its words, and what `json` says besides. */
interface Message {
    endedAt: string | null;
    /** Ids. */
    parts: string[];
    startedAt: string;
    state: "down" | "planned-over" | "planned" | "slow-over" | "slow" | "works";
    text: string;
}

const isoOf = (time: number): string => new Date(time).toISOString();

const ofIncident = (page: ResolvedPage, incident: Incident): Message => {
    const { endedAt, parts, startedAt } = incident;

    return {
        endedAt: endedAt === null ? null : isoOf(endedAt),
        parts,
        startedAt: isoOf(startedAt),
        state: endedAt === null ? "down" : "works",
        text: wordsOfIncident(page, incident),
    };
};

/** A hidden part is named as well: this goes to the owner only, and to no post. */
const ofSpell = (page: ResolvedPage, { endedAt, parts, startedAt }: Spell): Message => {
    const texts = TEXTS[page.language];
    const names = page.parts.filter(({ id }) => parts.includes(id)).map(({ name }) => name);
    const words = { name: page.name, parts: names.join(", "), since: readableTime(page, endedAt ?? startedAt) };

    return {
        endedAt: endedAt === null ? null : isoOf(endedAt),
        parts,
        startedAt: isoOf(startedAt),
        state: endedAt === null ? "slow" : "slow-over",
        text: endedAt === null ? texts.message_slow(words) : texts.message_slow_over(words),
    };
};

/** Never "works" at its end: nobody has checked yet. */
const ofWork = (page: ResolvedPage, work: Work): Message => {
    const texts = TEXTS[page.language];
    const parts = shownParts(page).filter(({ id }) => work.parts.length === 0 || work.parts.includes(id));
    const words = { name: page.name, title: work.title ?? (parts.map((part) => part.name).join(", ") || page.name) };
    const until = (): string => (work.endsAt === null ? texts.end_unknown() : texts.until({ time: readableTime(page, Date.parse(work.endsAt)) }));

    return {
        endedAt: work.endedAt === null ? null : isoOf(work.endedAt),
        parts: parts.map(({ id }) => id),
        startedAt: isoOf(Date.parse(work.startsAt)),
        state: work.endedAt === null ? "planned" : "planned-over",
        text: work.endedAt === null ? `${texts.message_planned(words)} ${until()}` : texts.message_planned_over(words),
    };
};

const FORMATS: Record<Webhook["format"], { body: (message: Message, page: ResolvedPage) => string; type: string }> = {
    // A name in the configuration must not call everyone.
    discord: { body: ({ text }) => JSON.stringify({ allowed_mentions: { parse: [] }, content: text }), type: JSON_TYPE },
    json: {
        body: ({ endedAt, parts, startedAt, state, text }, page) => JSON.stringify({ endedAt, page: page.id, parts, startedAt, state, text, url: page.url }),
        type: JSON_TYPE,
    },
    slack: { body: ({ text }) => JSON.stringify({ text }), type: JSON_TYPE },
    text: { body: ({ text }) => text, type: "text/plain; charset=utf-8" },
};

/** The errors of `fetch` can hold the whole address, and the log is no place for a secret. */
const post = async (send: Io["fetch"], address: string, init: RequestInit): Promise<Response> => {
    try {
        return await send(address, init);
    } catch {
        throw new Error("The webhook does not answer, or its address is not one");
    }
};

/** Where to remember that a message went out. */
interface Save {
    incident: (incident: Incident) => Promise<void>;
    slow: (spell: Spell) => Promise<void>;
    work: (work: Work) => Promise<void>;
}

/** The one thing to tell now. An outage goes first, planned work last. */
const dueOf = (page: ResolvedPage, { incidents, slow, work }: Pick<PageState, "incidents" | "slow" | "work">, save: Save) => {
    const incident = incidents.find((entry) => shouldTell(entry));

    if (incident) {
        return { message: ofIncident(page, incident), told: async (): Promise<void> => await save.incident(afterTelling(incident)) };
    }

    const spell = slow.find((entry) => shouldTell(entry));

    if (spell) {
        return { message: ofSpell(page, spell), told: async (): Promise<void> => await save.slow(afterTelling(spell)) };
    }

    const planned = work.find((entry) => shouldTell(entry));

    return planned && { message: ofWork(page, planned), told: async (): Promise<void> => await save.work(afterTelling(planned)) };
};

/**
 * One message a run, for the oldest incident, slow part or planned work that needs one. What was over before the first could be sent has only the second, and
 * slow parts and planned work none. An answer that gets lost can mean the same message twice: better than none.
 */
export const sendMessage = async (
    page: ResolvedPage,
    env: Record<string, unknown>,
    state: Pick<PageState, "incidents" | "slow" | "work">,
    send: Io["fetch"],
    save: Save,
): Promise<void> => {
    const due = page.webhook && dueOf(page, state, save);

    if (!due || !page.webhook) {
        return;
    }

    const { body, type } = FORMATS[page.webhook.format];
    const address = env[page.webhook.url.secret];

    if (typeof address !== "string") {
        throw new TypeError(`The webhook cannot be used: the Worker has no ${page.webhook.url.secret}`);
    }

    const response = await post(send, address, {
        body: body({ ...due.message, text: `${due.message.text} ${page.url}` }, page),
        headers: { "content-type": type, "user-agent": USER_AGENT },
        method: "POST",
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    await response.body?.cancel();

    if (!response.ok) {
        throw new Error(`The webhook answered ${String(response.status)}`);
    }

    await due.told();
};
