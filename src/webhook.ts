/** Tells the owner, in a chat or anywhere else, that something went down and that it is over. */
import type { Io } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";
import type { ResolvedPage, Webhook } from "./config.ts";
import { durationOf, isOver, partsOf, readableTime, titleOf } from "./incident-text.ts";
import type { Incident } from "./rules.ts";
import { shouldTell } from "./rules.ts";
import { TEXTS } from "./texts.ts";

const TIMEOUT_MS = 5000;
const JSON_TYPE = "application/json";

const messageOf = (page: ResolvedPage, incident: Incident): string => {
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

const FORMATS: Record<Webhook["format"], { body: (text: string, page: ResolvedPage, incident: Incident) => string; type: string }> = {
    // A name in the configuration must not call everyone.
    discord: { body: (text) => JSON.stringify({ allowed_mentions: { parse: [] }, content: text }), type: JSON_TYPE },
    json: {
        body: (text, page, { endedAt, parts, startedAt }) =>
            JSON.stringify({
                endedAt: endedAt === null ? null : new Date(endedAt).toISOString(),
                page: page.id,
                parts,
                startedAt: new Date(startedAt).toISOString(),
                state: endedAt === null ? "down" : "works",
                text,
                url: page.url,
            }),
        type: JSON_TYPE,
    },
    slack: { body: (text) => JSON.stringify({ text }), type: JSON_TYPE },
    text: { body: (text) => text, type: "text/plain; charset=utf-8" },
};

/** The errors of `fetch` can hold the whole address, and the log is no place for a secret. */
const post = async (send: Io["fetch"], address: string, init: RequestInit): Promise<Response> => {
    try {
        return await send(address, init);
    } catch {
        throw new Error("The webhook does not answer, or its address is not one");
    }
};

/**
 * One message a run, for the oldest incident that needs one. When it was over before the first could be sent, there is only the second. An answer
 * that gets lost can mean the same message twice: better than none.
 */
export const sendMessage = async (
    page: ResolvedPage,
    env: Record<string, unknown>,
    incidents: Incident[],
    send: Io["fetch"],
    save: (incident: Incident) => Promise<void>,
): Promise<void> => {
    const incident = incidents.find((entry) => shouldTell(entry));

    if (!incident || !page.webhook) {
        return;
    }

    const { body, type } = FORMATS[page.webhook.format];
    const address = env[page.webhook.url.secret];

    if (typeof address !== "string") {
        throw new TypeError(`The webhook cannot be used: the Worker has no ${page.webhook.url.secret}`);
    }

    const response = await post(send, address, {
        body: body(`${messageOf(page, incident)} ${page.url}`, page, incident),
        headers: { "content-type": type, "user-agent": USER_AGENT },
        method: "POST",
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    await response.body?.cancel();

    if (!response.ok) {
        throw new Error(`The webhook answered ${String(response.status)}`);
    }

    await save({ ...incident, message: isOver(incident) ? "done" : "sent" });
};
