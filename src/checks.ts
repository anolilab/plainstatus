import { CannotSay } from "./cannot-say.ts";
import type { Check, PartConfig, Reading, RequestOptions } from "./config.ts";
import { fetchElsewhere } from "./elsewhere.ts";

/** What a test replaces. */
export interface Io {
    /** Resolves once a TCP connection stands, and ends it. */
    connect: (host: string, port: number, signal: AbortSignal) => Promise<void>;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    wait: (ms: number) => Promise<void>;
}

/** `silent`: no answer came at all. `unclear`: one came, but says nothing about the part. `unasked`: we lack what we need to ask. */
type Answer = Reading | "silent" | "unasked" | "unclear";

/** Bot protection can let the checks through by it. */
export const USER_AGENT = "plainstatus";

const SLOW_AFTER = 5000;
const RETRY_AFTER = 2000;
/** What Cloudflare says when it will not connect a Worker there, and no less when the port is closed or the name leads nowhere. */
const REFUSED = /cannot connect to the specified address|TCP Loop detected|port .?25.? (?:is|are) prohibited/iu;
/** Somewhere else: tells "the product does not answer" from "this checker reaches nothing". */
const OUTSIDE_URL = "https://github.com/robots.txt";

/** A Worker holds six connections at once. The rest would wait inside their own time limit and look dead. */
const AT_ONCE = 5;
const LONGEST_TIMEOUT = 10_000;
/** For all first tries together, and again for all second tries, so that a run ends within its minute even when everything is dead. */
const ROUND = 22_000;

export const timeoutFor = (checks: number): number => Math.min(LONGEST_TIMEOUT, ROUND / Math.ceil(checks / AT_ONCE));

export type Limit = <T>(run: () => Promise<T>) => Promise<T>;

/** Runs a few at a time, in order. One is shared by all pages of a checker. */
export const createLimit = (): Limit => {
    const waiting: (() => void)[] = [];
    let running = 0;

    return async (run) => {
        if (running >= AT_ONCE) {
            await new Promise<void>((resolve) => {
                waiting.push(resolve);
            });
        } else {
            running += 1;
        }

        try {
            return await run();
        } finally {
            const next = waiting.shift();

            if (next) {
                next();
            } else {
                running -= 1;
            }
        }
    };
};

/** What the configuration or a check of its own names, and the Worker does not have, is our mistake: the part is then unknown and not down. */
const strict = (env: Record<string, unknown>): Record<string, unknown> =>
    new Proxy(env, {
        get: (target, name) => {
            if (typeof name === "string" && target[name] === undefined) {
                throw new CannotSay("unasked", `the Worker has no ${name}`);
            }

            return target[name as string];
        },
    });

const headersOf = (headers: RequestOptions["headers"], env: Record<string, unknown>): Record<string, string> =>
    Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name, typeof value === "string" ? value : String(env[value.secret])]));

/** Where a redirect leads, without what may be secret in it. */
const targetOf = (response: Response, from: string): string => {
    const target = URL.parse(response.headers.get("location") ?? "", from);

    return target ? target.origin + target.pathname : "nowhere";
};

const ask = async (send: Io["fetch"], url: string, options: RequestOptions, env: Record<string, unknown>, signal: AbortSignal): Promise<Answer> => {
    const response = await send(url, {
        body: options.body,
        cache: "no-store",
        headers: { "cache-control": "no-cache", "user-agent": USER_AGENT, ...headersOf(options.headers, env) },
        method: options.method,
        redirect: "manual",
        signal,
    });
    const isAccepted = (options.accept ?? [200]).includes(response.status);

    if (isAccepted && (options.includes !== undefined || options.read)) {
        const text = await response.text();

        if (options.includes !== undefined && !text.includes(options.includes)) {
            return "down";
        }

        return options.read ? options.read(JSON.parse(text)) : "works";
    }

    await response.body?.cancel();

    if (isAccepted) {
        return "works";
    }

    // Following it would ask more than a run may.
    if (response.status >= 300 && response.status < 400) {
        throw new CannotSay("unclear", `it redirects to ${targetOf(response, url)}. Write that address, or accept: [${String(response.status)}]`);
    }

    // A rate limit answered, not the part.
    return response.status === 429 ? "unclear" : "down";
};

const addressOf = ({ host, port }: Extract<Check, { kind: "tcp" }>): string => `${host}:${String(port)}`;

/**
 * A refusal alone says nothing about the part. An address that took a connection before is not forbidden to us, so there it means that nothing takes
 * the connection any more.
 */
const knock = async (connect: Io["connect"], check: Extract<Check, { kind: "tcp" }>, hasConnected: boolean, signal: AbortSignal): Promise<Answer> => {
    try {
        await connect(check.host, check.port, signal);

        return "works";
    } catch (error) {
        if (!hasConnected && error instanceof Error && REFUSED.test(error.message)) {
            throw new CannotSay(
                "unclear",
                `nothing takes a connection at ${addressOf(check)}, or Cloudflare lets no Worker connect there. It counts as down once it has taken one`,
            );
        }

        throw error;
    }
};

/** Never resolves, and fails once the time is up. For what does not take a signal. */
export const untilAborted = async (signal: AbortSignal): Promise<never> =>
    await new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timeout")));
    });

const tryOnce = async (
    check: Check,
    env: Record<string, unknown>,
    { connect, fetch: send }: Pick<Io, "connect" | "fetch">,
    { hasConnected, now }: { hasConnected: boolean; now: number },
    signal: AbortSignal,
): Promise<Answer> => {
    if (check.kind === "custom") {
        return await Promise.race([check.run(env, signal), untilAborted(signal)]);
    }

    if (check.kind === "report") {
        // `reports.ts` reads these.
        throw new CannotSay("unasked", "it reports itself");
    }

    if (check.kind === "tcp") {
        return await knock(connect, check, hasConnected, signal);
    }

    if (check.kind === "worker") {
        const binding = env[check.binding] as Fetcher;

        return await ask(async (url, init) => await binding.fetch(url, init), new URL(check.path, "https://worker").href, check.options, env, signal);
    }

    const url = new URL(check.url);

    // New each minute, so no cache can answer for a dead site.
    url.searchParams.set("plainstatus", String(now));

    return await ask(send, url.href, check.options, env, signal);
};

const reachesOutside = async (send: Io["fetch"], timeout: number): Promise<boolean> => {
    try {
        const response = await send(OUTSIDE_URL, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(timeout) });

        await response.body?.cancel();

        return true;
    } catch {
        return false;
    }
};

/** Like `AbortSignal.timeout`, but the timer ends with the work: a Durable Object with a timer left counts as busy until it rings. */
export const within = async <T>(timeout: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort();
    }, timeout);

    try {
        return await run(controller.signal);
    } finally {
        clearTimeout(timer);
    }
};

/** A part that may be slower than the time it gets would be called down before it is called slow. */
export const tooSlowFor = (parts: PartConfig[], timeout: number): PartConfig[] => parts.filter(({ slowAfter = SLOW_AFTER }) => slowAfter >= timeout);

/** What one minute found. */
export interface Found {
    /** The `tcp` parts that took a connection, each with its address. */
    connected: Record<string, string>;
    /** A part without one could not be checked, which is never "down". */
    readings: Record<string, Reading | undefined>;
}

/** One reading per part. */
export const readParts = async (
    parts: PartConfig[],
    env: Record<string, unknown>,
    { connect, fetch: send, wait }: Io,
    /** `reached`: for each `tcp` part, the address that last took a connection. */
    { limit, now, reached = {}, timeout }: { limit: Limit; now: number; reached?: Partial<Record<string, string>>; timeout: number },
): Promise<Found> => {
    const strictEnv = strict(env);
    const connected: Record<string, string> = {};
    const once = async ({ check, id, slowAfter = SLOW_AFTER }: PartConfig, from: Io["fetch"]): Promise<Answer> =>
        await limit(async () => {
            const started = Date.now();

            try {
                const address = check.kind === "tcp" ? addressOf(check) : undefined;
                const answer = await within(
                    timeout,
                    async (signal) => await tryOnce(check, strictEnv, { connect, fetch: from }, { hasConnected: address === reached[id], now }, signal),
                );

                if (address !== undefined && answer === "works") {
                    connected[id] = address;
                }

                return answer === "works" && Date.now() - started > slowAfter ? "slow" : answer;
            } catch (error) {
                if (error instanceof CannotSay) {
                    // eslint-disable-next-line no-console -- the Worker's log is where this is read.
                    console.error(`Part "${id}" cannot be checked: ${error.message}`);

                    return error.answer;
                }

                return "silent";
            }
        });
    const hasFailed = (answer: Answer): boolean => answer === "down" || answer === "silent";

    let answers = await Promise.all(
        parts.map(async (part) => {
            return { answer: await once(part, send), part };
        }),
    );

    if (answers.some(({ answer }) => hasFailed(answer))) {
        const second = fetchElsewhere(env, send, { now, timeout });

        await wait(RETRY_AFTER);
        answers = await Promise.all(
            answers.map(async ({ answer, part }) => {
                return { answer: hasFailed(answer) ? await once(part, second) : answer, part };
            }),
        );
    }

    const isOverNetwork = ({ check }: PartConfig): boolean => check.kind === "http" || check.kind === "tcp";
    // A refused port says nothing about the network, so it is no sign that something answered.
    const overNetwork = answers.filter(
        ({ answer, part }) => answer !== "unasked" && isOverNetwork(part) && !(answer === "unclear" && part.check.kind === "tcp"),
    );
    const isCutOff = overNetwork.length > 0 && overNetwork.every(({ answer }) => answer === "silent") && !(await reachesOutside(send, timeout));

    const readings = Object.fromEntries(
        answers.map(({ answer, part }) => {
            if (answer === "unasked" || answer === "unclear" || (isCutOff && isOverNetwork(part))) {
                return [part.id, undefined];
            }

            return [part.id, answer === "down" || answer === "silent" ? (part.failsAs ?? "down") : answer];
        }),
    );

    return { connected, readings };
};
