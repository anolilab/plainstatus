/** Whole minutes against a real D1 in workerd, with a stand-in for the network. */
import { generateKeyPairSync, verify } from "node:crypto";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createLimit, timeoutFor, USER_AGENT } from "./checks.ts";
import type { ResolvedPage, Webhook } from "./config.ts";
import { custom, http, report, resolvePage, secret, tcp, worker } from "./config.ts";
import { Elsewhere } from "./elsewhere.ts";
import { postsFrom } from "./issues.ts";
import type { CheckerEnv } from "./worker.ts";
import { CALLS, callsFor, createChecker, readStatus, tick } from "./worker.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 30, 23, 50);
const SITE = "https://app.example";
const BACKEND = "https://backend.example";
const GATEWAY = "https://gateway.example";
const OUTSIDE = "https://github.com";
/** How the hidden line of a post ends. */
const ONLY_SITE = / site -->$/u;
const LEAK = /example|500|secret/u;
const ISSUES = "/repos/owner/status/issues";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

interface Issue {
    body: string;
    labels?: string[];
    number: number;
    state: string;
    title: string;
    user: { type: string };
}

type GitHub = (request: { body: Partial<Issue>; method: string; path: string }) => Response;

/** Made anew for each test, but for the runtime and its database. */
const world = {} as {
    /** What each address answers; a missing one gives no answer at all. */
    answers: Record<string, () => Response>;
    calls: { method: string; path: string }[];
    db: D1Database;
    env: CheckerEnv;
    github: GitHub;
    issues: Issue[];
    page: ResolvedPage;
    /** What a host says to a connection. One that is missing takes it. */
    ports: Record<string, string>;
    runtime: Miniflare;
    waits: number[];
};

const healthy = (): Response => Response.json({ status: "ok" });
const service = (answer: () => Response) => ({ fetch: async () => answer() }) as unknown as Fetcher;

/** The few calls of GitHub's API the checker makes. */
const fakeGitHub: GitHub = ({ body, method, path }) => {
    if (path === "/repos/owner/status/installation") {
        return Response.json({ id: 7 });
    }

    if (path === "/app/installations/7/access_tokens") {
        return Response.json({ token: "installation-token" }, { status: 201 });
    }

    if (path === ISSUES && method === "POST") {
        const issue = { body: "", number: world.issues.length + 1, state: "open", title: "", user: { type: "Bot" }, ...body };

        world.issues.push(issue);

        return Response.json(issue, { status: 201 });
    }

    if (path === ISSUES) {
        return Response.json(world.issues);
    }

    const issue = world.issues.find(({ number }) => path === `${ISSUES}/${String(number)}`);

    if (issue && method === "PATCH") {
        Object.assign(issue, body);
    }

    return issue ? Response.json(issue) : new Response(null, { status: 404 });
};

const io = {
    connect: async (host: string): Promise<void> => {
        const refusal = world.ports[host];

        if (refusal !== undefined) {
            throw new Error(refusal);
        }
    },
    fetch: async (address: string, init: RequestInit): Promise<Response> => {
        const { hostname, origin, pathname: path } = new URL(address);

        expect(new Headers(init.headers).get("user-agent")).toBe(USER_AGENT);

        if (hostname === "api.github.com") {
            const method = init.method ?? "GET";

            world.calls.push({ method, path });

            return world.github({ body: JSON.parse((init.body as string | undefined) ?? "{}") as Partial<Issue>, method, path });
        }

        const answer = world.answers[origin];

        if (!answer) {
            throw new Error("no route to host");
        }

        return answer();
    },
    wait: async (ms: number): Promise<void> => {
        world.waits.push(ms);
    },
};

const LIMITS = { limit: createLimit(), timeout: timeoutFor(6) };
const minutes = async (from: number, to: number): Promise<void> => {
    for (let minute = from; minute < to; minute++) {
        await tick(world.page, world.env, START + minute * MINUTE, io, LIMITS);
    }
};

const status = async (minute: number) => await readStatus(world.page, world.db, START + minute * MINUTE);
const statesAt = async (minute: number): Promise<Record<string, string>> => {
    const { parts } = await status(minute);

    return Object.fromEntries(parts.map(({ id, state }) => [id, state]));
};

const down = (): Response => new Response("secret stack trace", { status: 500 });

beforeAll(async () => {
    world.runtime = new Miniflare(convertV4MiniflareOptions({ d1Databases: ["DB"], modules: true, script: "export default { fetch: () => new Response() }" }));
    world.db = (await world.runtime.getD1Database("DB")) as unknown as D1Database;
});

afterAll(async () => {
    await world.runtime.dispose();
});

beforeEach(async () => {
    // The checker makes it again.
    await world.db.batch(["page", "report"].map((table) => world.db.prepare(`DROP TABLE IF EXISTS ${table}`)));
    world.answers = { [BACKEND]: healthy, [GATEWAY]: healthy, [OUTSIDE]: healthy, [SITE]: healthy };
    world.issues = [];
    world.ports = {};
    world.calls = [];
    world.waits = [];
    world.github = fakeGitHub;
    world.env = {
        BROWSER: service(healthy),
        DB: world.db,
        DOCUMENTS: service(healthy),
        GITHUB_APP_ID: "42",
        GITHUB_PRIVATE_KEY: privateKey.export({ format: "pem", type: "pkcs1" }).toString(),
        INDEX: { query: async () => [] },
    };
    world.page = resolvePage({
        id: "example",
        name: "Example",
        parts: [
            { check: http(SITE, { accept: [200, 302] }), id: "site", name: "Website" },
            { check: http(`${BACKEND}/rpc`, { body: "{}", method: "POST" }), id: "chats", name: "Chats" },
            {
                check: http(`${GATEWAY}/health`, { read: (body) => (((body as { share?: number }).share ?? 0) >= 0.25 ? "slow" : "works") }),
                id: "models",
                name: "Models",
            },
            { check: worker("DOCUMENTS", "/health"), id: "documents", name: "Reading documents", problem: "Documents cannot be read" },
            { check: worker("BROWSER", "/health"), id: "browsing", name: "Browsing" },
            {
                check: custom<{ INDEX: { query: () => Promise<unknown> } }>(async (env) => {
                    await env.INDEX.query();

                    return "works";
                }),
                failsAs: "slow",
                id: "knowledge",
                name: "Knowledge",
            },
        ],
        posts: { authors: ["octocat"], repository: "owner/status" },
        url: "https://status.example",
    });
});

describe("a minute", () => {
    it("tells the page what works and what is down, and no address, code or error", async () => {
        world.env["DOCUMENTS"] = service(down);
        await minutes(0, 3);

        expect(await statesAt(3)).toEqual({ browsing: "works", chats: "works", documents: "down", knowledge: "works", models: "works", site: "works" });
        expect(JSON.stringify(await status(3))).not.toMatch(LEAK);
    });

    it("tries a failed check again before it believes it", async () => {
        const queue = [down];

        world.answers[SITE] = () => (queue.shift() ?? healthy)();
        await minutes(0, 3);

        expect(world.waits).toEqual([2000]);
        expect(await statesAt(3)).toMatchObject({ site: "works" });
    });

    it("believes what a part says about itself, and looks for a text", async () => {
        world.answers[GATEWAY] = () => Response.json({ share: 0.3 });
        world.page.parts[0] = { check: http(SITE, { includes: "Welcome" }), id: "site", name: "Website" };
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ models: "slow", site: "down" });

        world.answers[SITE] = () => new Response("<h1>Welcome</h1>");
        await minutes(3, 6);
        expect(await statesAt(6)).toMatchObject({ site: "works" });
    });

    it("says that a part is worse, not down, where the configuration says so", async () => {
        world.env["INDEX"] = {
            query: async () => {
                throw new Error("index");
            },
        };
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ knowledge: "slow" });
    });

    it("sends a secret from the Worker", async () => {
        const seen: (string | null)[] = [];
        const send = io.fetch;

        world.page.parts[0] = { check: http(SITE, { headers: { "x-token": secret("SITE_TOKEN") } }), id: "site", name: "Website" };
        world.env["SITE_TOKEN"] = "s3cret";
        await tick(
            world.page,
            world.env,
            START,
            {
                ...io,
                fetch: async (address, init) => {
                    seen.push(new Headers(init.headers).get("x-token"));

                    return await send(address, init);
                },
            },
            LIMITS,
        );

        expect(seen).toContain("s3cret");
        expect(JSON.stringify(await status(0))).not.toContain("s3cret");
    });

    it("does not call a part down when the Worker lacks a secret or a binding", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();

        world.page.parts[0] = { check: http(SITE, { headers: { "x-token": secret("SITE_TOKEN") } }), id: "site", name: "Website" };
        delete world.env["DOCUMENTS"];
        delete world.env["INDEX"];
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ browsing: "works", documents: "unknown", knowledge: "unknown", site: "unknown" });
        expect(log.mock.calls.flat()).toContain('Part "knowledge" cannot be checked: the Worker has no INDEX');
        expect(log.mock.calls.flat()).toContain('Part "site" cannot be checked: the Worker has no SITE_TOKEN');
        log.mockRestore();
    });

    it("does not call a part down that sends the visitor elsewhere, and tells the owner where", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();
        const redirect = (): Response => new Response(null, { headers: { location: "/en?token=secret" }, status: 301 });

        world.answers[BACKEND] = redirect;
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ chats: "unknown", site: "works" });
        expect(log.mock.calls[0]).toEqual(['Part "chats" cannot be checked: it redirects to https://backend.example/en. Write that address, or accept: [301]']);

        // As before for those who say that a redirect is fine.
        world.answers[SITE] = () => new Response(null, { status: 302 });
        await minutes(3, 6);
        expect(await statesAt(6)).toMatchObject({ site: "works" });
        log.mockRestore();
    });

    it("asks no more of the outside than the free plan allows, in the worst minute", async () => {
        const asked: string[] = [];

        world.page.parts = Array.from({ length: 20 }, (_, index) => {
            return { check: http(SITE), id: `p${String(index)}`, name: "Part" };
        });
        world.page.suppliers = ["a", "b", "c"].map((name) => {
            return { home: "https://supplier.example", name, url: "https://supplier.example/status.json" };
        });
        world.page.webhook = { format: "text", planned: true, url: secret("WEBHOOK_URL") };
        world.env["WEBHOOK_URL"] = "https://chat.example/";
        // No part answers, the webhook does neither, a post opens, and planned work starts.
        world.answers = {
            "https://status.example": () => Response.json([{ endsAt: null, parts: ["p0"], startsAt: new Date(START + 9 * MINUTE).toISOString() }]),
            [OUTSIDE]: healthy,
        };
        const run = async (minute: number): Promise<void> => {
            await tick(
                world.page,
                world.env,
                START + minute * MINUTE,
                {
                    ...io,
                    fetch: async (address, init) => {
                        asked.push(address);

                        return await io.fetch(address, init);
                    },
                },
                LIMITS,
            );
        };

        for (let minute = 0; minute < 9; minute++) {
            await Promise.allSettled([run(minute)]);
        }

        asked.length = 0;
        await Promise.allSettled([run(9)]);

        expect(world.issues).toHaveLength(1);
        expect(asked).toHaveLength(callsFor(20, 1, 3));
        expect(callsFor(20, 1, 3)).toBeLessThanOrEqual(CALLS);
    });

    it("calls a closed port down only when it has answered before, as Cloudflare refuses a forbidden one the same way", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();
        const refused = "proxy request failed, cannot connect to the specified address";

        world.page.parts = [
            { check: tcp("database.example", 5432), id: "database", name: "Database" },
            { check: tcp("proxied.example", 443), id: "proxied", name: "Proxied" },
        ];
        world.ports = { "proxied.example": refused };
        await minutes(0, 3);

        expect(await statesAt(3)).toEqual({ database: "works", proxied: "unknown" });
        expect(log.mock.calls.flat().join(" ")).toContain('Part "proxied" cannot be checked: nothing takes a connection at proxied.example:443');

        world.ports["database.example"] = refused;
        await minutes(3, 6);

        expect(await statesAt(6)).toEqual({ database: "down", proxied: "unknown" });

        // Another address under the same id has taken none yet.
        world.page.parts = [{ check: tcp("moved.example", 5432), id: "database", name: "Database" }];
        world.ports["moved.example"] = refused;
        await minutes(6, 20);

        // Right after the last minute: later everything is unknown for being old.
        expect(await statesAt(20)).toMatchObject({ database: "unknown" });
        log.mockRestore();
    });

    it("does not call a website down when the checker reaches nothing, because a port beside it is refused", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();

        world.page.parts = [
            { check: http(SITE), id: "site", name: "Website" },
            { check: tcp("proxied.example", 443), id: "proxied", name: "Proxied" },
        ];
        world.ports = { "proxied.example": "proxy request failed, cannot connect to the specified address" };
        world.answers = {};
        await minutes(0, 3);

        expect(await statesAt(3)).toEqual({ proxied: "unknown", site: "unknown" });
        log.mockRestore();
    });

    it("does not take a port that only ever stayed silent as one it may connect to", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();

        world.page.parts = [{ check: tcp("database.example", 5432), id: "database", name: "Database" }];
        world.ports = { "database.example": "timeout" };
        await minutes(0, 3);

        expect(await statesAt(3)).toEqual({ database: "down" });

        world.ports = { "database.example": "proxy request failed, cannot connect to the specified address" };
        await minutes(3, 6);

        expect(log.mock.calls.flat().join(" ")).toContain('Part "database" cannot be checked');
        log.mockRestore();
    });

    it("does not call a port down when the checker reaches nothing at all", async () => {
        world.page.parts = [{ check: tcp("shut.example", 5432), id: "shut", name: "Shut" }];
        world.ports = { "shut.example": "Network connection lost." };
        world.answers = {};
        // Any other failure than a refusal counts at once, but not here.
        await minutes(0, 3);

        expect(await statesAt(3)).toEqual({ shut: "unknown" });
    });

    it("raises no alarm for planned work, also when the page cannot be read for a while", async () => {
        const time = (minute: number): string => new Date(START + minute * MINUTE).toISOString();

        world.env["DOCUMENTS"] = service(down);
        world.answers["https://status.example"] = () => Response.json([{ endsAt: time(20), parts: ["documents"], startsAt: time(0) }]);
        await minutes(0, 2);
        delete world.answers["https://status.example"];
        await minutes(2, 15);

        expect(await statesAt(15)).toMatchObject({ documents: "planned", site: "works" });
        expect(world.calls).toEqual([]);

        // Something else than a list is not believed either.
        world.answers["https://status.example"] = () => Response.json({ error: "no" });
        await minutes(15, 23);

        expect(await statesAt(23)).toMatchObject({ documents: "down" });
    });

    describe("a service it stands on", () => {
        const SUPPLIER = "https://supplier.example";
        const troubled = () => Response.json({ status: { indicator: "major" } });
        const said = async (minute: number) => (await status(minute)).suppliers;

        beforeEach(() => {
            world.page.suppliers = [{ home: "https://supplier.example/", name: "Supplier", parts: ["site"], url: `${SUPPLIER}/status.json` }];
            world.answers[SUPPLIER] = vi.fn<() => Response>(troubled);
        });

        it("is asked only while a part that needs it is in trouble, and explains it as long", async () => {
            world.answers[BACKEND] = down;
            await minutes(0, 5);
            expect(world.answers[SUPPLIER]).not.toHaveBeenCalled();

            world.answers[SITE] = down;
            await minutes(5, 9);
            expect(await said(9)).toEqual([{ home: "https://supplier.example/", name: "Supplier" }]);
            expect((await status(9)).state).toBe("down");

            world.answers[SITE] = healthy;
            // In the last of these minutes it was still asked, and still said so.
            await minutes(9, 12);
            expect(await said(12)).toEqual([]);
        });

        it.each([
            ["an error", () => Response.json({ state: "down" }, { status: 500 })],
            ["no JSON", () => new Response("<html>")],
            ["a word nobody knows", () => Response.json({ status: { indicator: "purple" } })],
            ["that all is well", () => Response.json({ status: { indicator: "none" } })],
            ["nothing at all", undefined],
        ])("is not blamed when it answers %s", async (_name, answer) => {
            world.answers[SUPPLIER] =
                answer ??
                (() => {
                    throw new Error("no route to host");
                });

            world.answers[SITE] = down;
            await minutes(0, 5);

            expect(await said(5)).toEqual([]);
            expect((await status(5)).state).toBe("down");
        });

        it("may have a page like ours, or a form of its own", async () => {
            world.answers[SITE] = down;
            world.answers[SUPPLIER] = () => Response.json({ state: "slow" });
            await minutes(0, 4);
            expect(await said(4)).toHaveLength(1);

            world.page.suppliers = world.page.suppliers?.map((supplier) => {
                return { ...supplier, read: (body) => ((body as { ok: boolean }).ok ? "works" : "down") };
            });
            world.answers[SUPPLIER] = () => Response.json({ ok: true, state: "slow" });
            await minutes(4, 6);
            expect(await said(6)).toEqual([]);
        });

        it("tells nothing about a hidden part", async () => {
            world.page.parts = world.page.parts.map((part) => (part.id === "site" ? { ...part, hidden: true } : part));
            world.answers[SITE] = down;
            await minutes(0, 5);

            expect(await said(5)).toEqual([]);
            expect(world.answers[SUPPLIER]).not.toHaveBeenCalled();
        });
    });

    it("asks five at a time, and gives each less time when there are many", async () => {
        const limit = createLimit();
        let running = 0;
        let most = 0;

        await Promise.all(
            Array.from(
                { length: 12 },
                async () =>
                    await limit(async () => {
                        running += 1;
                        most = Math.max(most, running);
                        await Promise.resolve();
                        running -= 1;
                    }),
            ),
        );

        expect(most).toBe(5);
        expect([6, 20].map((count) => timeoutFor(count))).toEqual([10_000, 5500]);
    });

    it("keeps two pages apart", async () => {
        const other = { ...world.page, id: "other" };

        await minutes(0, 3);
        await tick(other, world.env, START + 2 * MINUTE, io, LIMITS);

        expect(await statesAt(3)).toMatchObject({ site: "works" });
        expect((await readStatus(other, world.db, START + 3 * MINUTE)).parts[0]?.state).toBe("unknown");
    });

    it("blames itself when it reaches nothing, not even the outside", async () => {
        await minutes(0, 3);
        world.answers = {};
        await minutes(3, 8);

        expect(await statesAt(8)).toMatchObject({ chats: "works", models: "works", site: "works" });
        expect(await statesAt(13)).toMatchObject({ chats: "unknown", models: "unknown", site: "unknown" });
    });

    it("blames itself also when one part could not even be asked", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();

        world.page.parts[0] = { check: http(SITE, { headers: { "x-token": secret("SITE_TOKEN") } }), id: "site", name: "Website" };
        world.answers = {};
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ chats: "unknown", models: "unknown", site: "unknown" });
        log.mockRestore();
    });

    it("calls the parts down when only they do not answer", async () => {
        world.answers = { [OUTSIDE]: healthy };
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ chats: "down", models: "down", site: "down" });
    });

    it("does not call our own rate limit an outage", async () => {
        world.answers[BACKEND] = () => new Response(null, { status: 429 });
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ chats: "unknown" });
    });

    it("keeps nothing of a run that hung until the next one was done", async () => {
        const { promise: release, resolve: resume } = Promise.withResolvers<undefined>();
        const { promise: hanging, resolve: hangs } = Promise.withResolvers<undefined>();

        await minutes(0, 3);

        const late = tick(
            world.page,
            world.env,
            START + 3 * MINUTE,
            {
                ...io,
                fetch: async (address, init) => {
                    hangs(undefined);
                    await release;

                    return await io.fetch(address, init);
                },
            },
            LIMITS,
        );

        await hanging;
        await minutes(4, 5);

        const before = await status(5);

        resume(undefined);
        await late;

        expect(await status(5)).toEqual(before);
        expect(before.checkedAt).toBe(new Date(START + 4 * MINUTE).toISOString());
    });

    it("counts a minute that is delivered twice once, and splits the days at midnight UTC", async () => {
        await minutes(0, 12);
        await minutes(11, 12);

        const { parts } = await status(12);

        // The first two minutes had no state yet.
        expect(parts[0]?.days).toEqual([
            { checked: 8, day: "2026-12-30", down: 0, slow: 0 },
            { checked: 2, day: "2026-12-31", down: 0, slow: 0 },
        ]);
    });
});

describe("a message", () => {
    const told: { body: string; type: string | null }[] = [];
    const listen = (format: Webhook["format"]): void => {
        told.length = 0;
        world.page.webhook = { format, url: secret("WEBHOOK_URL") };
        world.env["WEBHOOK_URL"] = "https://chat.example/secret-path";
        world.env["DOCUMENTS"] = service(down);
        delete world.env["GITHUB_APP_ID"];
    };
    const withChat = (answer: () => Response): typeof io => {
        return {
            ...io,
            fetch: async (address, init) => {
                if (address === "https://chat.example/secret-path") {
                    told.push({ body: init.body as string, type: new Headers(init.headers).get("content-type") });

                    return answer();
                }

                return await io.fetch(address, init);
            },
        };
    };
    const pass = async (from: number, to: number, answer: () => Response = healthy): Promise<void> => {
        for (let minute = from; minute < to; minute++) {
            await tick(world.page, world.env, START + minute * MINUTE, withChat(answer), LIMITS);
        }
    };

    it("goes out once when it is down, and once when it is over", async () => {
        listen("slack");
        await pass(0, 6);
        expect(told.map(({ body }) => JSON.parse(body) as unknown)).toEqual([
            { text: "Example: Documents cannot be read. Since 30 December 2026 at 23:50 UTC. https://status.example/" },
        ]);

        world.env["DOCUMENTS"] = service(healthy);
        await pass(6, 12);
        expect(told).toHaveLength(2);
        expect(told[1]?.body).toContain("Example works again since 30 December 2026 at 23:56 UTC, after 6\u{A0}minutes. It was: Documents cannot be read.");
    });

    it.each([
        ["discord", '{"allowed_mentions":{"parse":[]},"content":"Example: ', "application/json"],
        ["json", '{"endedAt":null,"page":"example","parts":["documents"],"startedAt":"2026-12-30T23:50:00.000Z","state":"down","text":"', "application/json"],
        ["text", "Example: Documents", "text/plain; charset=utf-8"],
    ] as const)("speaks %s", async (format, start, type) => {
        listen(format);
        await pass(0, 3);

        expect(told[0]?.body.startsWith(start)).toBe(true);
        expect(told[0]?.type).toBe(type);
    });

    describe("about planned work", () => {
        const time = (minute: number): string => new Date(START + minute * MINUTE).toISOString();
        const move = { endsAt: time(5), number: 7, parts: ["documents"], startsAt: time(1), title: "Database move" };
        const publish = (entries: object[]): void => {
            world.answers["https://status.example"] = () => Response.json(entries);
        };
        const heard = () => told.map(({ body }) => JSON.parse(body) as { state: string; text: string });

        beforeEach(() => {
            listen("json");
            // All works, so that nothing but the planned work is there to tell.
            world.env["DOCUMENTS"] = service(healthy);
            world.page.webhook = { format: "json", planned: true, url: secret("WEBHOOK_URL") };
            publish([move]);
        });

        it("comes when it starts and when it is over, and never says that it works", async () => {
            await pass(0, 9);

            expect(heard()).toEqual([
                {
                    endedAt: null,
                    page: "example",
                    parts: ["documents"],
                    startedAt: time(1),
                    state: "planned",
                    text: "Example: planned work is running: Database move. Until 30 December 2026 at 23:55 UTC. https://status.example/",
                    url: "https://status.example/",
                },
                {
                    endedAt: time(5),
                    page: "example",
                    parts: ["documents"],
                    startedAt: time(1),
                    state: "planned-over",
                    text: "Example: planned work is over: Database move. https://status.example/",
                    url: "https://status.example/",
                },
            ]);
        });

        it("does not call it over while the list cannot be read", async () => {
            publish([{ ...move, endsAt: null }]);
            await pass(0, 3);
            delete world.answers["https://status.example"];
            await pass(3, 9);

            expect(heard().map(({ state }) => state)).toEqual(["planned"]);

            publish([]);
            await pass(9, 11);

            expect(heard().map(({ state }) => state)).toEqual(["planned", "planned-over"]);
        });

        it("names the parts where an older build gave no title", async () => {
            publish([{ endsAt: null, parts: [], startsAt: time(0) }]);
            await pass(0, 1);

            expect(heard()[0]?.text).toBe(
                "Example: planned work is running: Website, Chats, Models, Reading documents, Browsing, Knowledge. The end is not known yet. https://status.example/",
            );
        });

        it("comes again until the webhook takes it", async () => {
            publish([{ ...move, endsAt: null }]);
            await expect(pass(1, 2, () => new Response(null, { status: 500 }))).rejects.toThrow("The webhook answered 500");
            await pass(2, 5);

            expect(told).toHaveLength(2);
        });

        it("is not sent to a webhook that did not ask", async () => {
            world.page.webhook = { format: "json", url: secret("WEBHOOK_URL") };
            await pass(0, 9);

            expect(told).toEqual([]);
        });

        it("goes out once, also in a minute that opens a post", async () => {
            world.env["GITHUB_APP_ID"] = "42";
            world.env["DOCUMENTS"] = service(down);
            publish([{ ...move, endsAt: null, parts: ["site"], startsAt: time(9) }]);
            await pass(0, 12);

            expect(world.issues).toHaveLength(1);
            expect(heard().map(({ state }) => state)).toEqual(["down", "planned"]);
        });
    });

    it("is all that anyone hears about a hidden part", async () => {
        listen("json");
        world.env["GITHUB_APP_ID"] = "42";
        world.page = {
            ...world.page,
            parts: world.page.parts.map((part) => (part.id === "documents" ? { ...part, hidden: true } : part)),
        };
        await pass(0, 12);

        expect(told.map(({ body }) => (JSON.parse(body) as { parts: string[] }).parts)).toEqual([["documents"]]);
        expect(world.issues).toEqual([]);
        expect(JSON.stringify(await status(12))).not.toContain("ocuments");

        // One that is seen fails with it: its post names the other one nowhere.
        world.answers[SITE] = down;
        await pass(12, 24);
        expect(world.issues).toMatchObject([{ title: "Problem with: Website" }]);
        expect(JSON.stringify(world.issues)).not.toContain("ocuments");

        // And someone who names it in a post is told that there is no such part.
        const issue = { body: "### Parts\n\nReading documents", closed_at: null, created_at: "2026-12-30T10:00:00Z", number: 9, state: "open" as const };
        const { mistakes, posts } = postsFrom(world.page, [{ ...issue, title: "Late", user: { login: "octocat", type: "User" } }], []);

        expect(mistakes[0]).toContain('no part is called "Reading documents"');
        expect(posts).toMatchObject([{ parts: [] }]);
    });

    it("about a hidden part and one about the others are two, also when both began in the same minute", async () => {
        listen("json");
        world.answers[SITE] = down;
        world.page = { ...world.page, parts: world.page.parts.map((part) => (part.id === "documents" ? { ...part, hidden: true } : part)) };
        await pass(0, 8);

        expect(told.map(({ body }) => (JSON.parse(body) as { parts: string[] }).parts)).toEqual([["site"], ["documents"]]);
    });

    it("may name a part that its post must not, once the part is hidden", async () => {
        listen("text");
        world.env["GITHUB_APP_ID"] = "42";
        world.answers[SITE] = down;
        await pass(0, 12);
        expect(world.issues[0]?.body).toContain("Website, Reading documents");

        world.issues = [];
        await world.db.prepare("DELETE FROM page").run();
        await pass(12, 15);
        world.page = { ...world.page, parts: world.page.parts.map((part) => (part.id === "documents" ? { ...part, hidden: true } : part)) };
        await pass(15, 27);
        expect(world.issues[0]?.body).toContain(": Website.");
        // Nor in the hidden line the checker finds it by.
        expect(world.issues[0]?.body).toMatch(ONLY_SITE);
    });

    it("is all that is left when the only part of a waiting post was hidden", async () => {
        listen("text");
        world.env["GITHUB_APP_ID"] = "42";
        world.github = () => new Response(null, { status: 500 });
        await pass(0, 9);
        await expect(pass(9, 10)).rejects.toThrow("GitHub answered 500");

        world.github = fakeGitHub;
        world.page = { ...world.page, parts: world.page.parts.map((part) => (part.id === "documents" ? { ...part, hidden: true } : part)) };
        await pass(10, 14);
        expect(world.issues).toEqual([]);

        // And it does not try again each minute.
        world.calls = [];
        await pass(14, 16);
        expect(world.calls).toEqual([]);
    });

    it("is tried again, never keeps the post back, and never shows its address", async () => {
        listen("text");
        world.env["GITHUB_APP_ID"] = "42";
        await pass(0, 2);

        const errorOf = async (minute: number, answer: () => Response): Promise<string> => {
            try {
                await pass(minute, minute + 1, answer);

                return "";
            } catch (error) {
                return String(error);
            }
        };

        for (let minute = 2; minute < 9; minute++) {
            expect(await errorOf(minute, () => new Response(null, { status: 500 }))).toBe("Error: The webhook answered 500");
        }

        // What `fetch` says about an address it cannot use.
        const refuse = (): Response => {
            throw new TypeError("Invalid URL: https://chat.example/secret-path");
        };

        expect(await errorOf(9, refuse)).toBe("Error: The webhook does not answer, or its address is not one");

        expect(world.issues).toHaveLength(1);

        await pass(10, 12);
        expect(told).toHaveLength(9);
    });
});

describe("the Worker", () => {
    const ask = async (path: string, env: CheckerEnv = world.env): Promise<Response> => {
        const { fetch } = createChecker([world.page]);

        return await fetch(
            new Request(`https://checker.example${path}`) as unknown as Parameters<typeof fetch>[0],
            env,
            {} as unknown as Parameters<typeof fetch>[2],
        );
    };

    it("answers for its page, to the page's own address only", async () => {
        await minutes(0, 3);

        const response = await ask("/example.json");

        expect(response.status).toBe(200);
        expect(response.headers.get("access-control-allow-origin")).toBe("https://status.example");
        expect(await response.json()).toMatchObject({ parts: [{ id: "site" }, {}, {}, {}, {}, {}] });
        expect((await ask("/example")).status).toBe(404);
        expect((await ask("/other.json")).status).toBe(404);
    });

    /** Others build on it. A line may be added here, but none changed or taken away. */
    it("keeps its promise about the JSON", async () => {
        world.answers[SITE] = down;
        await minutes(0, 3);
        // The Worker reads the real clock, and what the readings say is only believed for ten minutes.
        vi.useFakeTimers({ now: START + 3 * MINUTE, toFake: ["Date"] });

        const body = await (await ask("/example.json")).json();

        vi.useRealTimers();

        expect(Object.keys(body as object)).toEqual(["checkedAt", "parts", "state", "suppliers"]);
        expect(body).toMatchObject({ checkedAt: "2026-12-30T23:52:00.000Z", state: "down" });
        expect((body as { parts: unknown[] }).parts[0]).toEqual({
            days: [{ checked: 1, day: "2026-12-30", down: 1, slow: 0 }],
            id: "site",
            name: "Website",
            since: "2026-12-30T23:50:00.000Z",
            state: "down",
        });
    });

    it("has a badge that is as bad as the worst part, in the page's language", async () => {
        const badge = async (env?: CheckerEnv): Promise<string> => {
            const response = await ask("/example.svg", env);

            expect(response.status).toBe(200);
            expect(response.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");

            return await response.text();
        };

        await minutes(0, 3);

        vi.useFakeTimers({ now: START + 13 * MINUTE, toFake: ["Date"] });
        expect(await badge()).toContain("<title>Status: Unknown</title>");
        vi.setSystemTime(START + 3 * MINUTE);
        expect(await badge()).toContain("<title>Status: Works</title>");
        world.env["DOCUMENTS"] = service(down);
        await minutes(3, 6);
        world.page = { ...world.page, language: "de" };
        expect(await badge()).toContain("<title>Status: Ausgefallen</title>");

        const log = vi.spyOn(console, "error").mockReturnValue();

        expect(await badge({ ...world.env, DB: {} as D1Database })).toContain("<title>Status: Unbekannt</title>");
        log.mockRestore();
        vi.useRealTimers();
    });

    it("has a badge for each part on the page, with its name", async () => {
        const badge = async (path: string, env?: CheckerEnv): Promise<string> => await (await ask(path, env)).text();

        world.env["DOCUMENTS"] = service(down);
        await minutes(0, 3);
        vi.useFakeTimers({ now: START + 3 * MINUTE, toFake: ["Date"] });

        expect(await badge("/example/documents.svg")).toContain("<title>Reading documents: Down</title>");
        expect(await badge("/example/site.svg")).toContain("<title>Website: Works</title>");
        expect((await ask("/example/site.json")).status).toBe(404);
        expect((await ask("/other/site.svg")).status).toBe(404);

        const log = vi.spyOn(console, "error").mockReturnValue();

        expect(await badge("/example/site.svg", { ...world.env, DB: {} as D1Database })).toContain("<title>Website: Unknown</title>");
        log.mockRestore();
        vi.useRealTimers();
    });

    it("answers for a hidden part as for one that is not there", async () => {
        world.page = {
            ...world.page,
            parts: world.page.parts.map((part) => (part.id === "documents" ? { ...part, hidden: true } : part)),
            webhook: { format: "text", url: secret("WEBHOOK_URL") },
        };
        const answerTo = async (path: string, env: CheckerEnv): Promise<unknown> => {
            const response = await ask(path, env);

            return { body: await response.text(), headers: [...response.headers], status: response.status };
        };

        await minutes(0, 3);

        // Also when the database fails: no address of it is ever looked up there.
        for (const env of [world.env, { ...world.env, DB: {} as D1Database }]) {
            const missing = await answerTo("/example/nothing.svg", env);

            expect(missing).toMatchObject({ status: 404 });
            expect(await answerTo("/example/documents.svg", env)).toEqual(missing);
        }
    });

    describe("a part that reports itself", () => {
        const say = async (path: string, { body, token = "job-token" }: { body?: string; token?: string } = {}): Promise<number> => {
            const { fetch } = createChecker([world.page]);
            const request = new Request(`https://checker.example${path}`, { body, headers: { authorization: `Bearer ${token}` }, method: "POST" });
            const { status: code } = await fetch(request as unknown as Parameters<typeof fetch>[0], world.env, {} as unknown as Parameters<typeof fetch>[2]);

            return code;
        };
        const stateAt = async (minute: number): Promise<string | undefined> => (await statesAt(minute))["backup"];

        beforeEach(() => {
            vi.useFakeTimers({ now: START, toFake: ["Date"] });
            world.env["JOB_TOKEN"] = "job-token";
            world.page = resolvePage({
                ...world.page,
                parts: [...world.page.parts, { check: report({ every: 5, token: secret("JOB_TOKEN") }), id: "backup", name: "Backup" }],
            });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it("is unknown until its first word, works, and is down when it stays away", async () => {
            await minutes(0, 3);
            expect(await stateAt(3)).toBe("unknown");

            vi.setSystemTime(START + 3 * MINUTE);
            expect(await say("/example/backup")).toBe(204);
            await minutes(3, 9);
            expect(await stateAt(9)).toBe("works");

            // Five minutes, and three more in a row.
            await minutes(9, 12);
            expect(await stateAt(12)).toBe("down");

            vi.setSystemTime(START + 12 * MINUTE);
            expect(await say("/example/backup", { body: "slow\n" })).toBe(204);
            await minutes(12, 15);
            expect(await stateAt(15)).toBe("slow");
        });

        it("is not down because we lost its token", async () => {
            const log = vi.spyOn(console, "error").mockReturnValue();

            await say("/example/backup");
            await minutes(0, 3);
            delete world.env["JOB_TOKEN"];
            await minutes(3, 12);

            expect(await stateAt(12)).toBe("works");
            expect(log).toHaveBeenLastCalledWith('Part "backup" cannot report: the Worker has no JOB_TOKEN');
            log.mockRestore();
        });

        it("starts anew when nobody could report for long, instead of being late at once", async () => {
            const log = vi.spyOn(console, "error").mockReturnValue();
            const { parts } = world.page;

            await say("/example/backup");
            await minutes(0, 1);

            // The token was lost for longer than the part may be silent.
            delete world.env["JOB_TOKEN"];
            await minutes(1, 10);
            world.env["JOB_TOKEN"] = "job-token";
            await minutes(10, 14);
            expect(await stateAt(14)).toBe("unknown");

            // Taken out of the configuration, and in again.
            vi.setSystemTime(START + 14 * MINUTE);
            await say("/example/backup");
            await minutes(14, 15);
            world.page.parts = parts.filter(({ id }) => id !== "backup");
            await minutes(15, 25);
            world.page.parts = parts;
            await minutes(25, 29);
            expect(await stateAt(29)).toBe("unknown");

            // Asked in between, and reporting again.
            vi.setSystemTime(START + 29 * MINUTE);
            await say("/example/backup");
            await minutes(29, 33);
            expect(await stateAt(33)).toBe("works");
            world.page.parts = parts.map((part) => (part.id === "backup" ? { ...part, check: http(SITE) } : part)).filter(({ id }) => id === "backup");
            await minutes(33, 43);
            world.page.parts = parts;
            await minutes(43, 47);
            expect(await stateAt(47)).toBe("works");
            log.mockRestore();
        });

        it("is waited for, and that is a check: nobody has to look why there is none", async () => {
            world.page.parts = world.page.parts.filter(({ id }) => id === "backup");
            await minutes(0, 1);

            expect(await status(1)).toMatchObject({ checkedAt: "2026-12-30T23:50:00.000Z", state: "unknown" });

            // Without its token nobody can report, and that has to be looked at.
            const log = vi.spyOn(console, "error").mockReturnValue();

            delete world.env["JOB_TOKEN"];
            await minutes(1, 5);
            expect((await status(5)).checkedAt).toBe("2026-12-30T23:50:00.000Z");
            log.mockRestore();
        });

        it("is believed only with its token, and a stranger learns no names", async () => {
            const { answers } = world;

            world.answers = {};
            expect(
                await Promise.all([
                    say("/example/backup", { token: "wrong" }),
                    say("/example/backup", { token: "" }),
                    say("/example/site"),
                    say("/example/nothing"),
                    say("/other/backup"),
                    say("/example/backup", { body: "broken" }),
                    say("/example/backup", { body: "x".repeat(5000) }),
                ]),
            ).toEqual([401, 401, 401, 401, 404, 400, 400]);
            world.answers = answers;
            await minutes(0, 3);
            expect(await stateAt(3)).toBe("unknown");
        });

        it("writes no more than twice a minute, however often it is said", async () => {
            await say("/example/backup");

            const row = async () => await world.db.prepare("SELECT at, reading FROM report").first();
            const first = await row();

            vi.setSystemTime(START + 10_000);
            await say("/example/backup");
            expect(await row()).toEqual(first);
            await say("/example/backup", { body: "down" });
            expect(await row()).toEqual({ at: START + 10_000, reading: "down" });
        });
    });

    it("says that it cannot answer when its database is away", async () => {
        const log = vi.spyOn(console, "error").mockReturnValue();
        const response = await ask("/example.json", { ...world.env, DB: {} as D1Database });

        expect(response.status).toBe(503);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({});
        expect(log).toHaveBeenCalledOnce();
        log.mockRestore();
    });

    it("checks every page, and names in one error all that went wrong", async () => {
        const send = vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
            if (typeof address !== "string") {
                throw new TypeError("only addresses are asked for here");
            }

            return await io.fetch(address, init ?? {});
        });
        const webhook: Webhook = { format: "text", url: secret("WEBHOOK_URL") };
        const other = { ...world.page, id: "other", parts: world.page.parts.slice(0, 1), webhook: { ...webhook, url: secret("OTHER_URL") } };
        const { scheduled } = createChecker([{ ...world.page, webhook }, other]);
        const at = async (minute: number): Promise<void> => {
            await scheduled(
                { cron: "* * * * *", noRetry: () => undefined, scheduledTime: START + minute * MINUTE } as ScheduledController,
                world.env,
                {} as ExecutionContext,
            );
        };

        world.answers[SITE] = down;
        await minutes(0, 2);
        await tick(resolvePage(other), world.env, START, io, LIMITS);
        await tick(resolvePage(other), world.env, START + MINUTE, io, LIMITS);
        await expect(at(2)).rejects.toThrow(
            "The webhook cannot be used: the Worker has no WEBHOOK_URL; The webhook cannot be used: the Worker has no OTHER_URL",
        );
        send.mockRestore();
    }, 30_000);
});

describe("a scheduled run", () => {
    const page = (): ResolvedPage => resolvePage({ ...world.page, parts: [{ check: custom(async () => "works"), id: "own", name: "Own" }], posts: undefined });
    const at = (minute: number): ScheduledController => {
        return { cron: "* * * * *", noRetry: () => undefined, scheduledTime: START + minute * MINUTE };
    };
    /** What Cloudflare does with the class. `broken` stands for all the ways in which it does not. */
    const cloudflare = (broken?: "after" | "before") => {
        const places: unknown[] = [];
        const namespace = {
            get: (_id: string, { locationHint }: DurableObjectNamespaceGetDurableObjectOptions) => {
                places.push(locationHint);

                return {
                    fetch: async (url: string, init: RequestInit) => {
                        if (broken === "before") {
                            throw new Error("Durable Object is overloaded");
                        }

                        const response = await new Elsewhere({}, world.env).fetch(new Request(url, init));

                        if (broken === "after") {
                            throw new Error("Durable Object reset because its code was updated");
                        }

                        return response;
                    },
                };
            },
            idFromName: (name: string) => name,
        };

        return { env: { ...world.env, ELSEWHERE: namespace as unknown as DurableObjectNamespace }, places };
    };
    const checked = async (minute: number): Promise<number | undefined> =>
        (await readStatus(page(), world.db, START + minute * MINUTE)).parts[0]?.days.reduce((sum, day) => sum + day.checked, 0);

    it("happens in the Durable Object, on two continents in turn", async () => {
        const { env, places } = cloudflare();
        const { scheduled } = createChecker([page()]);

        for (const minute of [0, 1, 2, 3]) {
            await scheduled(at(minute), env, {} as ExecutionContext);
        }

        expect(await checked(3)).toBe(2);
        expect(new Set(places)).toEqual(new Set(["enam", "weur"]));
        expect(places[0]).not.toBe(places[1]);
        expect(places.slice(2)).toEqual(places.slice(0, 2));
    });

    it.each(["before", "after"] as const)("counts a minute once when Cloudflare fails %s it", async (moment) => {
        const log = vi.spyOn(console, "error").mockReturnValue();
        const { env } = cloudflare(moment);
        const { scheduled } = createChecker([page()]);

        for (const minute of [0, 1, 2, 3]) {
            await scheduled(at(minute), env, {} as ExecutionContext);
        }

        expect(await checked(3)).toBe(2);
        expect(log).toHaveBeenCalledTimes(4);
        log.mockRestore();
    });

    it("leaves no timer behind, as Cloudflare counts the Durable Object as busy until it rings", async () => {
        const signals: (AbortSignal | null | undefined)[] = [];
        const watched = {
            ...io,
            fetch: async (address: string, init: RequestInit) => {
                signals.push(init.signal);

                return await io.fetch(address, init);
            },
        };

        await tick(world.page, world.env, START, watched, { limit: createLimit(), timeout: 200 });
        await new Promise((resolve) => {
            setTimeout(resolve, 400);
        });

        expect(signals.length).toBeGreaterThan(1);
        expect(signals.filter((signal) => signal?.aborted !== false)).toEqual([]);
    });

    it("fails with what went wrong there, and does not run again for that", async () => {
        const { env, places } = cloudflare();
        const { scheduled } = createChecker([page()]);

        env.DB = {
            prepare: () => {
                throw new Error("D1 is away");
            },
        } as unknown as D1Database;
        world.env.DB = env.DB;
        await expect(scheduled(at(0), env, {} as ExecutionContext)).rejects.toThrow("D1 is away");
        expect(places).toHaveLength(1);
        world.env.DB = world.db;
    });
});

describe("a post", () => {
    beforeEach(() => {
        world.env["DOCUMENTS"] = service(down);
    });

    const recover = (): void => {
        world.env["DOCUMENTS"] = service(healthy);
    };

    it("opens after ten failed minutes and closes with the end written under it", async () => {
        await minutes(0, 9);
        expect(world.calls).toEqual([]);

        await minutes(9, 12);
        expect(world.issues).toMatchObject([{ labels: ["plainstatus"], state: "open", title: "Documents cannot be read" }]);

        // The owner writes more into it.
        Object.assign(world.issues[0] ?? {}, { body: "We found it." });
        recover();
        await minutes(12, 15);

        expect(world.issues).toMatchObject([
            {
                body: "We found it.\n\nIt works again since 31 December 2026 at 00:02 UTC, after 12\u{A0}minutes.\n\n<!-- plainstatus-end:1798675320000 -->",
                state: "closed",
            },
        ]);

        world.calls = [];
        await minutes(15, 17);
        expect(world.calls).toEqual([]);
    });

    it("is read by the page as it was written by the checker", async () => {
        const read = () =>
            postsFrom(
                world.page,
                world.issues.map(({ body, number, state, title, user }) => {
                    return {
                        body,
                        closed_at: state === "open" ? null : "2026-12-31T00:09:00Z",
                        created_at: "2026-12-30T23:59:00Z",
                        number,
                        state: state === "open" ? "open" : "closed",
                        title,
                        user: { login: "app[bot]", type: user.type },
                    };
                }),
                [],
            ).posts;

        world.env["BROWSER"] = service(down);
        await minutes(0, 10);
        expect(read()).toMatchObject([{ endsAt: null, parts: ["documents", "browsing"], startsAt: "2026-12-30T23:50:00.000Z" }]);

        recover();
        world.env["BROWSER"] = service(healthy);
        await minutes(10, 14);
        expect(read()).toMatchObject([{ endsAt: "2026-12-31T00:00:00.000Z" }]);
    });

    it("does not say that a part works again when it was only taken out", async () => {
        await minutes(0, 10);
        world.page.parts = world.page.parts.filter(({ id }) => id !== "documents");
        await minutes(10, 12);

        expect(world.issues[0]?.state).toBe("closed");
        expect(world.issues[0]?.body).toContain("Since 31 December 2026 at 00:00 UTC we no longer check this.");
        expect(world.issues[0]?.body).not.toContain("works again");
    });

    it("says what is wrong with the key, and not what is in it", async () => {
        world.env["GITHUB_PRIVATE_KEY"] = "s3cret";
        await minutes(0, 9);

        await expect(minutes(9, 10)).rejects.toThrow("GITHUB_PRIVATE_KEY is not a private key");
        await expect(minutes(10, 11)).rejects.not.toThrow("s3cret");
    });

    it("is not opened twice when GitHub's answer got lost", async () => {
        world.github = (request) => {
            const response = fakeGitHub(request);

            return request.path === ISSUES && request.method === "POST" ? new Response(null, { status: 502 }) : response;
        };
        await minutes(0, 9);
        await expect(minutes(9, 10)).rejects.toThrow("GitHub answered 502 to POST");

        await minutes(10, 12);
        expect(world.issues).toHaveLength(1);
    });

    it("is not opened a second time by a run that hung, while the next one opens it", async () => {
        const gate = () => {
            const { promise: reached, resolve: reach } = Promise.withResolvers<undefined>();
            const { promise: opened, resolve: open } = Promise.withResolvers<undefined>();

            return {
                open: () => open(undefined),
                pass: async () => {
                    reach(undefined);
                    await opened;
                },
                reached,
            };
        };
        const [check, post] = [gate(), gate()];

        await minutes(0, 9);

        const late = tick(world.page, world.env, START + 9 * MINUTE, { ...io, wait: check.pass }, LIMITS);

        await check.reached;

        const next = tick(
            world.page,
            world.env,
            START + 10 * MINUTE,
            {
                ...io,
                fetch: async (address, init) => {
                    if (address.startsWith("https://api.github.com")) {
                        await post.pass();
                    }

                    return await io.fetch(address, init);
                },
            },
            LIMITS,
        );

        await post.reached;
        check.open();
        await late;
        expect(world.calls).toEqual([]);

        post.open();
        await next;
        expect(world.issues).toHaveLength(1);
    });

    it("still appears, and closes, when GitHub was away until it was over", async () => {
        world.github = () => new Response(null, { status: 503 });
        await minutes(0, 9);
        await expect(minutes(9, 10)).rejects.toThrow("GitHub answered 503");
        recover();
        await expect(minutes(10, 11)).rejects.toThrow("GitHub answered 503");
        world.github = fakeGitHub;
        await minutes(11, 15);

        expect(world.issues).toMatchObject([{ state: "closed" }]);
    });

    it("that the owner closed or deleted is left alone, and no second one opens", async () => {
        await minutes(0, 10);
        Object.assign(world.issues[0] ?? {}, { body: "Not a problem.", state: "closed" });
        await minutes(10, 13);
        recover();
        await minutes(13, 17);

        expect(world.issues).toMatchObject([{ body: "Not a problem.", state: "closed" }]);
        expect(world.calls.filter(({ method }) => method === "PATCH")).toEqual([]);
    });

    it("does not take a stranger's issue with the same marker for its own", async () => {
        world.issues = [{ body: `<!-- plainstatus:${String(START)} -->`, number: 1, state: "open", title: "", user: { type: "User" } }];
        await minutes(0, 10);

        expect(world.issues).toHaveLength(2);
    });

    it("never appears without the credential", async () => {
        delete world.env.GITHUB_PRIVATE_KEY;
        await minutes(0, 15);

        expect(world.calls).toEqual([]);
        expect(await statesAt(15)).toMatchObject({ documents: "down" });
    });

    it("is signed with the App's key", async () => {
        const send = io.fetch;
        let proof = "";

        await minutes(0, 9);
        await tick(
            world.page,
            world.env,
            START + 9 * MINUTE,
            {
                ...io,
                fetch: async (address, init) => {
                    if (address.endsWith("/installation")) {
                        proof = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
                    }

                    return await send(address, init);
                },
            },
            LIMITS,
        );

        const [head = "", claims = "", signature = ""] = proof.split(".", 3);

        expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({ iss: "42" });
        expect(verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    });
});
