/** The hidden lines in a post of the checker: how it finds the post again, and how the page learns its times and parts. */
import type { Incident } from "./rules.ts";

/** The owner may rewrite the whole text of a post. The label still says whose it is, and only who may write in the repository can set one. */
export const LABEL = "plainstatus";

const START = /<!-- plainstatus:(\d+) ([a-z0-9,-]*) ?-->/u;
const END = /<!-- plainstatus-end:(\d+) -->/u;

/** The part that stays the same when more parts fail. */
export const startOf = ({ startedAt }: Pick<Incident, "startedAt">): string => `<!-- plainstatus:${String(startedAt)} `;

export const writeStart = (incident: Pick<Incident, "parts" | "startedAt">): string => `${startOf(incident)}${incident.parts.join(",")} -->`;

export const writeEnd = (endedAt: number): string => `<!-- plainstatus-end:${String(endedAt)} -->`;

/** Someone can have changed the number. */
const timeOf = (match: RegExpExecArray | null): string | undefined => {
    const time = new Date(Number(match?.[1]));

    return Number.isNaN(time.getTime()) ? undefined : time.toISOString();
};

export interface Marks {
    endedAt?: string;
    parts?: string[];
    startedAt?: string;
}

export const readMarks = (body: string): Marks => {
    const start = START.exec(body);

    return { endedAt: timeOf(END.exec(body)), parts: start?.[2]?.split(",").filter(Boolean), startedAt: timeOf(start) };
};
