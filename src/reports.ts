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

/** Somebody can: the Worker has the token. */
export const canReport = ({ check }: ReportPart, env: Record<string, unknown>): boolean => typeof env[check.token.secret] === "string";
const isLate = ({ check }: ReportPart, { at }: Report, now: number): boolean => now - at > check.every * MINUTE;

/** One reading per part. None as long as it never reported, and when nobody could: both say nothing about the part. */
export const readReports = (parts: ReportPart[], reports: Report[], env: Record<string, unknown>, now: number): Record<string, Reading | undefined> =>
    Object.fromEntries(
        parts.map((part) => {
            const { check, failsAs = "down", id } = part;
            const last = reports.find((entry) => entry.part === id);

            if (!canReport(part, env)) {
                // eslint-disable-next-line no-console -- the Worker's log is where this is read.
                console.error(`Part "${id}" cannot report: the Worker has no ${check.token.secret}`);

                return [id, undefined];
            }

            if (!last) {
                return [id, undefined];
            }

            const reading = isLate(part, last, now) ? "down" : last.reading;

            return [id, reading === "down" ? failsAs : reading];
        }),
    );

/**
 * The last word of each part. One from a time when nobody could report is forgotten, or the part would be late at once: its token was missing, or it
 * was not in the configuration (`known` holds those that reported themselves in the minute before).
 */
export const loadReports = async (
    env: Record<string, unknown> & { DB: D1Database },
    page: string,
    parts: ReportPart[],
    { known, now }: { known: string[]; now: number },
): Promise<Report[]> => {
    if (parts.length === 0) {
        return [];
    }

    const { results } = await withTables(
        env.DB,
        async () => await env.DB.prepare("SELECT part, at, reading FROM report WHERE page = ?").bind(page).all<Report>(),
    );
    const isGood = (report: Report): boolean =>
        parts.some((part) => part.id === report.part && canReport(part, env) && (known.includes(part.id) || !isLate(part, report, now)));
    const old = results.filter((report) => !isGood(report));

    if (old.length > 0) {
        await env.DB.batch(old.map(({ part }) => env.DB.prepare("DELETE FROM report WHERE page = ? AND part = ?").bind(page, part)));
    }

    return results.filter((report) => isGood(report));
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
