/** The checker: a Worker on a schedule of one minute, for one page or several. */
import { badgeOf } from "./badge.ts";
import type { Io, Limit } from "./checks.ts";
import { addressOf, createLimit, readParts, timeoutFor, tooSlowFor, USER_AGENT, within } from "./checks.ts";
import type { PageConfig, PartConfig, ResolvedPage } from "./config.ts";
import { resolvePage, shownParts } from "./config.ts";
import { minuteOf, runElsewhere } from "./elsewhere.ts";
import { MINUTE } from "./limits.ts";
import type { Planned } from "./planned.ts";
import { isSameWork, readPlanned } from "./planned.ts";
import { appOf, updatePosts } from "./posts.ts";
import { canReport, isReporting, loadReports, readReports, takeReport } from "./reports.ts";
import type { Incident, PageState, PublicStatus, Work } from "./rules.ts";
import { EMPTY_STATE, isSameIncident, nextState, publicStatus } from "./rules.ts";
import { askSuppliers, publicSuppliers } from "./suppliers.ts";
import { withTables } from "./table.ts";
import { sendMessage } from "./webhook.ts";

export { Elsewhere } from "./elsewhere.ts";

export interface CheckerEnv extends Record<string, unknown> {
    DB: D1Database;
    /** Without it a run has 10 milliseconds of computing time on the free plan, and its second look comes from the same place as the first. */
    ELSEWHERE?: DurableObjectNamespace;
}

/** What Cloudflare's free plan gives a run. */
export const CALLS = 50;
/** Calls to the outside at most, for one part and for one page. A new kind of call belongs in here. */
const A_PART = { retry: 1, try: 1 };
const A_PAGE = { github: 4, message: 1, outside: 1, planned: 1 };

const sum = (calls: Record<string, number>): number => Object.values(calls).reduce((all, count) => all + count, 0);

export const callsFor = (parts: number, pages: number, suppliers = 0): number => parts * sum(A_PART) + pages * sum(A_PAGE) + suppliers;

/** What the page says is planned. When it cannot be read, what was known before stays: work does not turn into an outage because the page is slow. */
const askPlanned = async (page: ResolvedPage, known: Planned[], io: Io, now: number, timeout: number): Promise<Planned[]> => {
    if (page.posts === undefined) {
        return [];
    }

    const url = new URL("planned.json", page.url);

    url.searchParams.set("plainstatus", String(now));

    try {
        return await within(timeout, async (signal) => {
            const response = await io.fetch(url.href, { headers: { "user-agent": USER_AGENT }, signal });

            return response.ok ? readPlanned(await response.json()) : known;
        });
    } catch {
        return known;
    }
};

const save = async (db: D1Database, page: string, minute: number, state: PageState): Promise<boolean> => {
    // A run that hung until the next one began keeps nothing, or it would put an older state over a newer one.
    const { meta } = await db.prepare("UPDATE page SET state = ? WHERE id = ? AND minute = ?").bind(JSON.stringify(state), page, minute).run();

    return meta.changes > 0;
};

/** Every cause in one line, as the log shows the message of an error and not what is inside of it. */
const reasonsOf = (results: PromiseSettledResult<unknown>[]): string =>
    results
        .flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []))
        .map((reason) => (reason instanceof Error ? reason.message : String(reason)))
        .join("; ");

/** One minute of one page: check, apply the rules, keep the result, then bring the posts up to date. */
export const tick = async (page: ResolvedPage, env: CheckerEnv, now: number, io: Io, limits: { limit: Limit; timeout: number }): Promise<void> => {
    const minute = Math.floor(now / MINUTE);
    // Takes the minute and reads the state in one step. No row: this minute was delivered twice.
    const row = await withTables(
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

    const app = appOf(env, page.posts?.repository);
    const before = { ...EMPTY_STATE, ...(JSON.parse(row.state) as Partial<PageState>) };
    const reporting = page.parts.filter((part) => isReporting(part));
    const ports = page.parts.flatMap(({ check, id }) => (check.kind === "tcp" ? [{ address: addressOf(check), id }] : []));
    const taken = new Set<string>();
    const watched: Io = {
        ...io,
        connect: async (host, port, signal) => {
            await io.connect(host, port, signal);
            taken.add(addressOf({ host, kind: "tcp", port }));
        },
    };
    const [planned, asked, reports, suppliers] = await Promise.all([
        limits.limit(async () => await askPlanned(page, before.planned, io, now, limits.timeout)),
        readParts(
            page.parts.filter((part) => !isReporting(part)),
            env,
            watched,
            {
                ...limits,
                now,
                reached: new Set(
                    ports.filter(({ address, id }) => before.parts.some((part) => part.id === id && part.reached === address)).map(({ id }) => id),
                ),
            },
        ),
        loadReports(env, page.id, reporting, { known: before.reporting, now }),
        askSuppliers(page, before, io.fetch, limits.limit),
    ]);
    const state = nextState(before, page.parts, {
        canPost: app !== undefined,
        canTell: page.webhook !== undefined,
        canTellWork: page.webhook?.planned === true,
        connected: Object.fromEntries(ports.filter(({ address }) => taken.has(address)).map(({ address, id }) => [id, address])),
        isWaiting: reporting.some((part) => !part.hidden && canReport(part, env)),
        now,
        planned,
        readings: { ...asked, ...readReports(reporting, reports, env, now) },
        reporting: reporting.map(({ id }) => id),
        suppliers,
    });

    if (!(await save(env.DB, page.id, minute, state))) {
        return;
    }

    // Each save writes the whole row, so it must hold what the ones before it changed.
    let kept = state;
    const keep = async (changed: Incident): Promise<void> => {
        kept = { ...kept, incidents: kept.incidents.map((incident) => (isSameIncident(incident, changed) ? changed : incident)) };

        await save(env.DB, page.id, minute, kept);
    };
    const keepWork = async (changed: Work): Promise<void> => {
        kept = { ...kept, work: kept.work.map((work) => (isSameWork(work, changed) ? changed : work)) };

        await save(env.DB, page.id, minute, kept);
    };
    const message = await Promise.allSettled([sendMessage(page, env, state, io.fetch, { incident: keep, work: keepWork })]);
    // After it, as both write the same row. A chat that does not answer must not keep the post back.
    const post = await Promise.allSettled([app && updatePosts(app, page, kept.incidents, io.fetch, keep)]);
    const reasons = reasonsOf([...message, ...post]);

    if (reasons) {
        throw new Error(reasons);
    }
};

export const readStatus = async (page: PageConfig, db: D1Database, now: number): Promise<PublicStatus> => {
    const row = await withTables(db, async () => await db.prepare("SELECT state FROM page WHERE id = ?").bind(page.id).first<{ state: string }>());

    const state: PageState = { ...EMPTY_STATE, ...(row && (JSON.parse(row.state) as Partial<PageState>)) };
    const status = publicStatus(shownParts(page), state, now);

    return { ...status, suppliers: publicSuppliers(page, state.suppliers, status.parts) };
};

/** For what nothing waits for, and whose failure says nothing new. */
const letGo = async (promise: Promise<unknown>): Promise<void> => {
    await Promise.allSettled([promise]);
};

const io: Io = {
    connect: async (host, port, signal) => {
        // Only the Workers runtime has it, and Node loads this file as well.
        const { connect } = await import("cloudflare:sockets");
        const socket = connect({ hostname: host, port });

        // It fails with the same as `opened`.
        letGo(socket.closed);

        try {
            await Promise.race([
                socket.opened,
                new Promise<never>((_resolve, reject) => {
                    signal.addEventListener("abort", () => reject(new Error("timeout")));
                }),
            ]);
        } finally {
            // One that never stood may take its time.
            letGo(socket.close());
        }
    },
    fetch: async (url, init) => await fetch(url, init),
    wait: async (ms) => {
        await new Promise((resolve) => {
            setTimeout(resolve, ms);
        });
    },
};

const cacheOf = (status: PublicStatus | undefined): string => (status ? "public, max-age=30" : "no-store");

/** Without a status the page says that it cannot check, which is true. */
const jsonAnswer = (page: ResolvedPage, status: PublicStatus | undefined): Response =>
    Response.json(status ?? {}, {
        headers: { "access-control-allow-origin": new URL(page.url).origin, "cache-control": cacheOf(status) },
        status: status ? 200 : 503,
    });

/** Always a picture that can be seen: with an error's status a browser shows a broken one. */
const badgeAnswer = (page: ResolvedPage, status: PublicStatus | undefined, part?: PartConfig): Response => {
    const state = part ? status?.parts.find(({ id }) => id === part.id)?.state : status?.state;

    return new Response(badgeOf(page, state ?? "unknown", part?.name), {
        headers: { "cache-control": cacheOf(status), "content-type": "image/svg+xml; charset=utf-8" },
    });
};

/** Everything that can be asked for. A hidden part has no address here, so it is answered like one that is not there. */
const routesOf = (page: ResolvedPage): { page: ResolvedPage; part?: PartConfig; path: string }[] => [
    { page, path: `/${page.id}.json` },
    { page, path: `/${page.id}.svg` },
    ...shownParts(page).map((part) => {
        return { page, part, path: `/${page.id}/${part.id}.svg` };
    }),
];

/** The Worker's default export. */
export const createChecker = (configs: PageConfig[]): Required<Pick<ExportedHandler<CheckerEnv>, "fetch" | "scheduled">> => {
    const pages = configs.map((config) => resolvePage(config));
    const routes = pages.flatMap((page) => routesOf(page));
    const parts = pages.flatMap((page) => page.parts).filter((part) => !isReporting(part));
    const suppliers = pages.flatMap((page) => page.suppliers ?? []);
    const timeout = timeoutFor(parts.length);
    const [tooSlow] = tooSlowFor(parts, timeout);

    if (callsFor(parts.length, pages.length, suppliers.length) > CALLS) {
        throw new Error(
            `${String(parts.length)} parts and ${String(suppliers.length)} suppliers on ${String(pages.length)} pages are too many for one checker. Deploy a second one.`,
        );
    }

    if (tooSlow) {
        throw new Error(
            `${String(parts.length)} parts leave each ${String(timeout)} milliseconds to answer. Give "${tooSlow.id}" a smaller slowAfter, or deploy a second checker.`,
        );
    }

    if (new Set(pages.map(({ id }) => id)).size < pages.length) {
        throw new Error("Two pages have the same id.");
    }

    const run = async (env: Record<string, unknown>, time: number): Promise<void> => {
        const limits = { limit: createLimit(), timeout };
        const reasons = reasonsOf(await Promise.allSettled(pages.map(async (page) => await tick(page, env as CheckerEnv, time, io, limits))));

        if (reasons) {
            throw new Error(reasons);
        }
    };

    minuteOf.run = run;

    return {
        async fetch(request, env) {
            const { pathname } = new URL(request.url);

            if (request.method === "POST") {
                const [, id, part = ""] = pathname.split("/", 3);
                const reported = pages.find((entry) => entry.id === id);

                return reported ? await takeReport(reported, part, request, env) : new Response("Not found", { status: 404 });
            }

            const route = routes.find(({ path }) => path === pathname);

            if (!route || request.method !== "GET") {
                return new Response("Not found", { status: 404 });
            }

            const { page, part } = route;
            const answer = pathname.endsWith(".svg") ? badgeAnswer : jsonAnswer;

            try {
                return answer(page, await readStatus(page, env.DB, Date.now()), part);
            } catch (error) {
                // eslint-disable-next-line no-console -- the Worker's log is where this is read.
                console.error("The status cannot be read", error);

                return answer(page, undefined, part);
            }
        },

        async scheduled({ scheduledTime }, env) {
            await runElsewhere(env, scheduledTime, run);
        },
    };
};
