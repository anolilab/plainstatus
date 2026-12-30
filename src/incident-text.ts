/** An incident in words, for the post and for the message. */
import type { PartConfig, ResolvedPage } from "./config.ts";
import { MINUTE } from "./limits.ts";
import type { Incident } from "./rules.ts";
import { TEXTS } from "./texts.ts";

export const readableTime = ({ language, timeZone }: Pick<ResolvedPage, "language" | "timeZone">, time: number): string =>
    new Date(time).toLocaleString(language === "en" ? "en-GB" : language, {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "long",
        timeZone,
        timeZoneName: "short",
        year: "numeric",
    });

/** Those that are still in the configuration. */
export const partsOf = (page: ResolvedPage, incident: Incident): PartConfig[] => page.parts.filter(({ id }) => incident.parts.includes(id));

export const titleOf = (page: ResolvedPage, incident: Incident): string => {
    const { post } = TEXTS[page.language];
    const parts = partsOf(page, incident);
    const [only] = parts;

    return only && parts.length === 1 ? (only.problem ?? post.one(only.name)) : post.several(page.name);
};

/** How long it lasted. */
export const durationOf = (page: ResolvedPage, { endedAt, startedAt }: Incident & { endedAt: number }): string =>
    TEXTS[page.language].duration(Math.round((endedAt - startedAt) / MINUTE));

export const isOver = (incident: Incident): incident is Incident & { endedAt: number } => incident.endedAt !== null;
