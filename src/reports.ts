/** Parts that nobody asks: they say themselves that they ran. For a job at night, or for something that sleeps and must not be woken each minute. */
import { createHash, timingSafeEqual } from "node:crypto";

import type { Check, PartConfig, Reading, ResolvedPage } from "./config.ts";
import { MINUTE } from "./limits.ts";
import { withTables } from "./table.ts";

type ReportCheck = Extract<Check, { kind: "report" }>;
export type ReportPart = PartConfig & { check: ReportCheck };

export interface Report {
    at: number;
    part: string;
    reading: Reading;
}

/** Far more often than a job runs, and yet the free plan's written rows cannot be used up by one that went wild. */
const SAME_AGAIN_AFTER = MINUTE / 2;
const LONGEST_WORD = 10;
const WORDS = new Set<string>(["down", "slow", "works"] satisfies Reading[]);

export const isReporting = (part: PartConfig): part is ReportPart => part.check.kind === "report";

/** One reading per part. None as long as it never reported, and when nobody could: both say nothing about the part. */
export const readReports = (parts: ReportPart[], reports: Report[], env: Record<string, unknown>, now: number): Record<string, Reading | undefined> =>
    Object.fromEntries(
        parts.map(({ check, failsAs = "down", id }) => {
            const last = reports.find(({ part }) => part === id);

            if (typeof env[check.token.secret] !== "string") {
                // eslint-disable-next-line no-console -- the Worker's log is where this is read.
                console.error(`Part "${id}" cannot report: the Worker has no ${check.token.secret}`);

                return [id, undefined];
            }

            if (!last) {
                return [id, undefined];
            }

            const reading = now - last.at > check.every * MINUTE ? "down" : last.reading;

            return [id, reading === "down" ? failsAs : reading];
        }),
    );

export const loadReports = async (db: D1Database, page: string): Promise<Report[]> => {
    const { results } = await withTables(db, async () => await db.prepare("SELECT part, at, reading FROM report WHERE page = ?").bind(page).all<Report>());

    return results;
};

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

/** Takes the same time for every wrong token. */
const isToken = (given: string | null, secret: unknown): boolean =>
    typeof secret === "string" && secret !== "" && timingSafeEqual(digest(given ?? ""), digest(`Bearer ${secret}`));

/**
 * `POST /<page>/<part>` with the part's token. The body may be one word, `works`, `slow` or `down`. Without it, it works. The same answer for a wrong
 * token and for a part that is not there: a stranger learns no names.
 */
export const takeReport = async (page: ResolvedPage, id: string, request: Request, env: Record<string, unknown> & { DB: D1Database }): Promise<Response> => {
    const part = page.parts.filter((entry) => isReporting(entry)).find((entry) => entry.id === id);

    if (!part || !isToken(request.headers.get("authorization"), env[part.check.token.secret])) {
        return new Response("No part here takes this token\n", { status: 401 });
    }

    if (Number(request.headers.get("content-length") ?? 0) > LONGEST_WORD) {
        return new Response("Say works, slow or down\n", { status: 400 });
    }

    const text = await request.text();
    const word = text.trim() || "works";

    if (!WORDS.has(word)) {
        return new Response("Say works, slow or down\n", { status: 400 });
    }

    await withTables(
        env.DB,
        async () =>
            await env.DB.prepare(
                `INSERT INTO report (page, part, at, reading) VALUES (?, ?, ?, ?)
                 ON CONFLICT (page, part) DO UPDATE SET at = excluded.at, reading = excluded.reading
                 WHERE excluded.at - report.at >= ? OR excluded.reading <> report.reading`,
            )
                .bind(page.id, id, Date.now(), word, SAME_AGAIN_AFTER)
                .run(),
    );

    return new Response(null, { status: 204 });
};
