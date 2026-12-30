/** Tells the owner, in a chat or anywhere else, that something went down and that it is over. */
import type { Io } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";
import type { PageConfig, Webhook } from "./config.ts";
import { readableTime, titleOf } from "./posts.ts";
import type { Incident } from "./rules.ts";
import { TEXTS } from "./texts.ts";

const TIMEOUT_MS = 5000;

const messageOf = (page: PageConfig, incident: Incident): string => {
    const { duration, message } = TEXTS[page.language ?? "en"];
    const title = titleOf(page, incident);

    return incident.endedAt === null
        ? message.down(page.name, title, readableTime(page, incident.startedAt))
        : message.over(page.name, title, readableTime(page, incident.endedAt), duration(Math.round((incident.endedAt - incident.startedAt) / 60_000)));
};

const bodyOf = (format: Webhook["format"], page: PageConfig, incident: Incident): string => {
    const text = `${messageOf(page, incident)} ${page.url}`;

    switch (format) {
        case "discord": {
            // A name in the configuration must not call everyone.
            return JSON.stringify({ allowed_mentions: { parse: [] }, content: text });
        }
        case "json": {
            return JSON.stringify({
                endedAt: incident.endedAt === null ? null : new Date(incident.endedAt).toISOString(),
                page: page.id,
                parts: incident.parts,
                startedAt: new Date(incident.startedAt).toISOString(),
                state: incident.endedAt === null ? "down" : "works",
                text,
                url: page.url,
            });
        }
        case "slack": {
            return JSON.stringify({ text });
        }
        default: {
            return text;
        }
    }
};

/**
 * One message a run, for the oldest incident that needs one. When it was over before the first could be sent, there is only the second. An answer
 * that gets lost can mean the same message twice: better than none.
 */
export const sendMessage = async (
    page: PageConfig,
    env: Record<string, unknown>,
    incidents: Incident[],
    send: Io["fetch"],
    save: (incident: Incident) => Promise<void>,
): Promise<void> => {
    const incident = incidents.find(({ endedAt, message }) => (message === "sent" ? endedAt !== null : message === "wanted"));

    if (!incident || !page.webhook) {
        return;
    }

    const { format, url } = page.webhook;
    const address = env[url.secret];

    if (typeof address !== "string") {
        throw new TypeError(`The webhook cannot be used: the Worker has no ${url.secret}`);
    }

    const response = await send(address, {
        body: bodyOf(format, page, incident),
        headers: { "content-type": format === "text" ? "text/plain; charset=utf-8" : "application/json", "user-agent": USER_AGENT },
        method: "POST",
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    await response.body?.cancel();

    if (!response.ok) {
        // Never its address: the log is no place for a secret.
        throw new Error(`The webhook answered ${String(response.status)}`);
    }

    await save({ ...incident, message: incident.endedAt === null ? "sent" : "done" });
};
