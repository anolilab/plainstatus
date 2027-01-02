/** The second look, by the real class in workerd, against a server on this computer. */
import { once } from "node:events";
import type { IncomingMessage, Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import type { Io } from "./checks.ts";
import { createLimit, readParts, USER_AGENT } from "./checks.ts";
import type { Reading, RequestOptions } from "./config.ts";
import { http, secret } from "./config.ts";
import { Elsewhere } from "./elsewhere.ts";

const MINUTE = 60_000;
const world = {} as {
    asked: IncomingMessage[];
    delay: number;
    elsewhere: DurableObjectNamespace;
    runtime: Miniflare;
    server: Server;
    site: string;
    status: number;
};

beforeAll(async () => {
    world.server = createServer((request, response) => {
        world.asked.push(request);

        // Never answers.
        if (world.status === 0) {
            return;
        }

        setTimeout(() => response.writeHead(world.status, { location: "/moved" }).end("Welcome"), world.delay);
    }).listen(0, "127.0.0.1");
    await once(world.server, "listening");
    world.site = `http://127.0.0.1:${String((world.server.address() as AddressInfo).port)}/`;
    world.runtime = new Miniflare(
        convertV4MiniflareOptions({
            durableObjects: { ELSEWHERE: { className: "Elsewhere", useSQLite: true } },
            modules: true,
            script: `export ${Elsewhere.toString()}\nexport default { fetch: () => new Response() }`,
        }),
    );
    world.elsewhere = (await world.runtime.getDurableObjectNamespace("ELSEWHERE")) as unknown as DurableObjectNamespace;
});

afterAll(async () => {
    await world.runtime.dispose();
    world.server.close();
});

beforeEach(() => {
    world.asked = [];
    world.delay = 0;
    world.status = 200;
});

/** Nothing can be reached from here but GitHub. */
const cutOffHere: Io["fetch"] = async (url) => {
    if (url.startsWith("https://github.com")) {
        return new Response();
    }

    throw new Error("no route to host");
};

const readingOf = async (
    url: string,
    {
        env = { ELSEWHERE: world.elsewhere },
        here = cutOffHere,
        now = 0,
        options,
    }: { env?: Record<string, unknown>; here?: Io["fetch"]; now?: number; options?: RequestOptions } = {},
): Promise<Reading | undefined> => {
    const {
        readings: { site },
    } = await readParts(
        [{ check: http(url, options), id: "site", name: "Website" }],
        env,
        { connect: async () => undefined, fetch: here, wait: async () => undefined },
        { limit: createLimit(), now, timeout: 1000 },
    );

    return site;
};

it("does not call a part down that answers somewhere else, and asks it there as it does here", async () => {
    const options = { body: "{}", headers: { "x-token": secret("TOKEN") }, includes: "Welcome", method: "POST" };

    expect(await readingOf(world.site, { env: { ELSEWHERE: world.elsewhere, TOKEN: "123" }, options })).toBe("works");
    expect(world.asked).toHaveLength(1);
    expect(world.asked[0]).toMatchObject({ headers: { "user-agent": USER_AGENT, "x-token": "123" }, method: "POST" });
    expect(await readingOf(world.site, { env: {} })).toBe("down");
});

it("calls it down when it fails there as well, with an answer or without one", async () => {
    world.status = 500;
    expect(await readingOf(world.site)).toBe("down");
    expect(await readingOf("http://127.0.0.1:1/")).toBe("down");
});

it("still blames itself when nothing at all can be reached, from here or from there", async () => {
    const nothing: Io["fetch"] = async () => {
        throw new Error("no network");
    };

    expect(await readingOf("http://127.0.0.1:1/", { here: nothing })).toBeUndefined();
});

it("is not asked when the first try from here is good", async () => {
    expect(await readingOf(world.site, { here: async () => new Response() })).toBe("works");
    expect(world.asked).toEqual([]);
});

it("gives a part there all the time it has", async () => {
    world.delay = 900;
    expect(await readingOf(world.site)).toBe("works");
});

it("follows no redirect there either", async () => {
    world.status = 302;
    expect(await readingOf(world.site, { options: { accept: [302] } })).toBe("works");
    expect(world.asked.map(({ url }) => url)).toEqual(["/?plainstatus=0"]);
});

it("looks from two places in turn", async () => {
    const places: unknown[] = [];
    const watched = {
        get: (id: DurableObjectId, options: DurableObjectNamespaceGetDurableObjectOptions) => {
            places.push(options.locationHint);

            return world.elsewhere.get(id, options);
        },
        idFromName: (name: string) => world.elsewhere.idFromName(name),
    };

    for (const minute of [0, 1, 2]) {
        expect(await readingOf(world.site, { env: { ELSEWHERE: watched }, now: minute * MINUTE })).toBe("works");
    }

    expect(places).toEqual(["weur", "enam", "weur"]);
});

it("gives up there before we do here, and tells the product nothing about that", async () => {
    world.status = 0;
    expect(await readingOf(world.site)).toBe("down");
    expect(world.asked[0]?.headers).not.toHaveProperty(Elsewhere.TIMEOUT);
});

it("does not blame the part when Cloudflare never comes back", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    const hanging = {
        get: () => {
            return {
                fetch: async (_url: string, { signal }: RequestInit) =>
                    await new Promise((_resolve, reject) => {
                        signal?.addEventListener("abort", () => {
                            reject(new Error("aborted"));
                        });
                    }),
            };
        },
        idFromName: () => "id",
    };

    expect(await readingOf(world.site, { env: { ELSEWHERE: hanging } })).toBeUndefined();
    expect(log).toHaveBeenCalledWith('Part "site" cannot be checked: the second look from elsewhere did not come back');
    log.mockRestore();
});

it("looks from here when Cloudflare cannot run it, and does not blame the part for that", async () => {
    const broken = {
        get: () => {
            return {
                fetch: async () => {
                    throw new Error("Durable Object is overloaded");
                },
            };
        },
        idFromName: () => "id",
    };
    let tries = 0;
    const secondTime: Io["fetch"] = async () => {
        tries += 1;

        return new Response(null, { status: tries === 1 ? 500 : 200 });
    };

    expect(await readingOf(world.site, { env: { ELSEWHERE: broken }, here: secondTime })).toBe("works");
    expect(tries).toBe(2);
});
