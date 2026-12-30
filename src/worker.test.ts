/** Whole minutes against a real D1 in workerd, with a stand-in for the network. */
import { generateKeyPairSync, verify } from "node:crypto";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createLimit, timeoutFor, USER_AGENT } from "./checks.ts";
import type { PageConfig, Webhook } from "./config.ts";
import { custom, http, secret, worker } from "./config.ts";
import type { CheckerEnv } from "./worker.ts";
import { readStatus, tick } from "./worker.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 30, 23, 50);
const SITE = "https://app.example";
const BACKEND = "https://backend.example";
const GATEWAY = "https://gateway.example";
const OUTSIDE = "https://github.com";
const LEAK = /example|500|secret/u;
const ISSUES = "/repos/owner/status/issues";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

interface Issue {
    body: string;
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
    page: PageConfig;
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
    await world.db.prepare("DROP TABLE IF EXISTS page").run();
    world.answers = { [BACKEND]: healthy, [GATEWAY]: healthy, [OUTSIDE]: healthy, [SITE]: healthy };
    world.issues = [];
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
    world.page = {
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
                check: custom(async (env) => {
                    await (env["INDEX"] as { query: () => Promise<unknown> }).query();

                    return "works";
                }),
                failsAs: "slow",
                id: "knowledge",
                name: "Knowledge",
            },
        ],
        repository: "owner/status",
        url: "https://status.example",
    };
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
        await minutes(0, 3);

        expect(await statesAt(3)).toMatchObject({ browsing: "works", documents: "unknown", site: "unknown" });
        expect(log.mock.calls.flat()).toContain('Part "site" cannot be checked: the Worker has no SITE_TOKEN');
        log.mockRestore();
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
            { text: "Example: Documents cannot be read. Since 30 December at 23:50 UTC. https://status.example" },
        ]);

        world.env["DOCUMENTS"] = service(healthy);
        await pass(6, 12);
        expect(told).toHaveLength(2);
        expect(told[1]?.body).toContain("Example works again since 30 December at 23:56 UTC, after 6\u{A0}minutes. It was: Documents cannot be read.");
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

    it("is tried again, never keeps the post back, and never shows its address", async () => {
        listen("text");
        world.env["GITHUB_APP_ID"] = "42";
        await pass(0, 2);

        for (let minute = 2; minute < 10; minute++) {
            await expect(pass(minute, minute + 1, () => new Response(null, { status: 500 }))).rejects.toThrow("The webhook answered 500");
        }

        expect(world.issues).toHaveLength(1);

        await pass(10, 12);
        expect(told).toHaveLength(9);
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
        expect(world.issues).toMatchObject([{ state: "open", title: "Documents cannot be read" }]);

        // The owner writes more into it.
        Object.assign(world.issues[0] ?? {}, { body: "We found it." });
        recover();
        await minutes(12, 15);

        expect(world.issues).toMatchObject([
            {
                body: "We found it.\n\nIt works again since 31 December at 00:02 UTC, after 12\u{A0}minutes.\n\n<!-- plainstatus-end:1798675320000 -->",
                state: "closed",
            },
        ]);

        world.calls = [];
        await minutes(15, 17);
        expect(world.calls).toEqual([]);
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
