/** The checker: a Worker on a schedule of one minute, for one page or several. */
import type { Io, Limit } from "./checks.ts";
import { createLimit, readParts, timeoutFor, USER_AGENT } from "./checks.ts";
import type { PageConfig } from "./config.ts";
import type { Planned } from "./planned.ts";
import { readPlanned } from "./planned.ts";
import { appOf, updatePosts } from "./posts.ts";
import type { Incident, PageState } from "./rules.ts";
import { EMPTY_STATE, nextState, publicStatus } from "./rules.ts";
import { sendMessage } from "./webhook.ts";

export interface CheckerEnv extends Record<string, unknown> {
    DB: D1Database;
}

/**
 * Cloudflare's free plan gives a run 50 calls to the outside: two tries a part, one look elsewhere, one at what is planned, one message and
 * four calls to GitHub a page.
 */
const CALLS = 50;

/** What the page says is planned. When it cannot be read, what was known before stays: work does not turn into an outage because the page is slow. */
const askPlanned = async (page: PageConfig, known: Planned[], io: Io, now: number, timeout: number): Promise<Planned[]> => {
    if (page.repository === undefined) {
        return [];
    }

    const url = new URL("planned.json", page.url.endsWith("/") ? page.url : `${page.url}/`);

    url.searchParams.set("plainstatus", String(now));

    try {
        const response = await io.fetch(url.href, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(timeout) });

        return response.ok ? readPlanned(await response.json()) : known;
    } catch {
        return known;
    }
};

/** One row per page, with everything that is kept about it (`PageState`). `minute` is the last one that was checked. */
const TABLE = "CREATE TABLE IF NOT EXISTS page (id TEXT PRIMARY KEY, minute INTEGER NOT NULL, state TEXT NOT NULL)";

/** Makes the table when it is missed, so that nobody has to. */
const withTable = async <T>(db: D1Database, run: () => Promise<T>): Promise<T> => {
    try {
        return await run();
    } catch (error) {
        if (!(error instanceof Error && error.message.includes("no such table"))) {
            throw error;
        }

        await db.prepare(TABLE).run();

        return await run();
    }
};

const save = async (db: D1Database, page: string, minute: number, state: PageState): Promise<boolean> => {
    // A run that hung until the next one began keeps nothing, or it would put an older state over a newer one.
    const { meta } = await db.prepare("UPDATE page SET state = ? WHERE id = ? AND minute = ?").bind(JSON.stringify(state), page, minute).run();

    return meta.changes > 0;
};

/** One minute of one page: check, apply the rules, keep the result, then bring the posts up to date. */
export const tick = async (page: PageConfig, env: CheckerEnv, now: number, io: Io, limits: { limit: Limit; timeout: number }): Promise<void> => {
    const minute = Math.floor(now / 60_000);
    // Takes the minute and reads the state in one step. No row: this minute was delivered twice.
    const row = await withTable(
        env.DB,
        async () =>
            await env.DB.prepare(
                `INSERT INTO page (id, minute, state) VALUES (?, ?, ?)
                 ON CONFLICT (id) DO UPDATE SET minute = excluded.minute WHERE excluded.minute > page.minute RETURNING state`,
            )
                .bind(page.id, minute, JSON.stringify(EMPTY_STATE))
                .first<{ state: string }>(),
    );

    if (!row) {
        return;
    }

    const app = appOf(env, page.repository);
    const before = { ...EMPTY_STATE, ...(JSON.parse(row.state) as Partial<PageState>) };
    const [planned, readings] = await Promise.all([
        limits.limit(async () => await askPlanned(page, before.planned, io, now, limits.timeout)),
        readParts(page.parts, env, io, { ...limits, now }),
    ]);
    const state = nextState(
        before,
        page.parts.map(({ id }) => id),
        { canPost: app !== undefined, canTell: page.webhook !== undefined, now, planned, readings },
    );

    if (!(await save(env.DB, page.id, minute, state))) {
        return;
    }

    let { incidents } = state;
    const keep = async (changed: Incident): Promise<void> => {
        incidents = incidents.map((incident) => (incident.startedAt === changed.startedAt ? changed : incident));

        await save(env.DB, page.id, minute, { ...state, incidents });
    };
    const errors: unknown[] = [];

    // One after the other, as both write the same row. A chat that does not answer must not keep the post back.
    for (const inform of [
        async () => await sendMessage(page, env, incidents, io.fetch, keep),
        async () => await (app && updatePosts(app, page, incidents, io.fetch, keep)),
    ]) {
        try {
            await inform();
        } catch (error) {
            errors.push(error);
        }
    }

    if (errors.length > 0) {
        throw errors.length === 1 ? errors[0] : new AggregateError(errors, "Neither the message nor the post went out");
    }
};

export const readStatus = async (page: PageConfig, db: D1Database, now: number): Promise<ReturnType<typeof publicStatus>> => {
    const row = await withTable(db, async () => await db.prepare("SELECT state FROM page WHERE id = ?").bind(page.id).first<{ state: string }>());

    return publicStatus(page.parts, { ...EMPTY_STATE, ...(row && (JSON.parse(row.state) as Partial<PageState>)) }, now);
};

const io: Io = {
    fetch: async (url, init) => await fetch(url, init),
    wait: async (ms) => {
        await new Promise((resolve) => {
            setTimeout(resolve, ms);
        });
    },
};

/** The Worker's default export. */
export const createChecker = (pages: PageConfig[]): Required<Pick<ExportedHandler<CheckerEnv>, "fetch" | "scheduled">> => {
    const parts = pages.flatMap((page) => page.parts).length;

    if (parts * 2 + pages.length * 7 > CALLS) {
        throw new Error(`${String(parts)} parts on ${String(pages.length)} pages are too many for one checker. Deploy a second one.`);
    }

    if (new Set(pages.map(({ id }) => id)).size < pages.length) {
        throw new Error("Two pages have the same id.");
    }

    return {
        async fetch(request, env) {
            const { pathname } = new URL(request.url);
            const page = pages.find(({ id }) => pathname === `/${id}.json`);

            if (!page || request.method !== "GET") {
                return new Response("Not found", { status: 404 });
            }

            const headers = { "access-control-allow-origin": new URL(page.url).origin };

            try {
                return Response.json(await readStatus(page, env.DB, Date.now()), { headers: { ...headers, "cache-control": "public, max-age=30" } });
            } catch (error) {
                // eslint-disable-next-line no-console -- the Worker's log is where this is read.
                console.error("The status cannot be read", error);

                // The page then says that it cannot check, which is true.
                return Response.json({}, { headers: { ...headers, "cache-control": "no-store" }, status: 503 });
            }
        },

        async scheduled({ scheduledTime }, env) {
            const limits = { limit: createLimit(), timeout: timeoutFor(parts) };
            const results = await Promise.allSettled(pages.map(async (page) => await tick(page, env, scheduledTime, io, limits)));
            const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));

            if (errors.length > 0) {
                throw new AggregateError(errors, "A page could not be checked or posted");
            }
        },
    };
};
