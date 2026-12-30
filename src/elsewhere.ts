/** Where a run happens, and where its second look comes from: always on two continents. What does not answer in one place may answer everywhere else. */
import { CannotSay } from "./cannot-say.ts";
import type { Io } from "./checks.ts";
import { MINUTE } from "./limits.ts";

/** In turn, a minute each: when one of them is in trouble, only every other minute is missing, and that is forgiven. */
const PLACES = ["weur", "enam"] as const;

type Place = (typeof PLACES)[number];

/** Where this minute runs, and the other one for its second look. */
const placesOf = (now: number): [Place, Place] => (Math.floor(now / MINUTE) % PLACES.length === 0 ? [PLACES[1], PLACES[0]] : [PLACES[0], PLACES[1]]);

/** A new one each time: one that failed once stays broken. */
const stubOf = (namespace: DurableObjectNamespace, place: Place): DurableObjectStub => namespace.get(namespace.idFromName(place), { locationHint: place });

const namespaceOf = (env: Record<string, unknown>): DurableObjectNamespace | undefined => env["ELSEWHERE"] as DurableObjectNamespace | undefined;

type Run = (env: Record<string, unknown>, time: number) => Promise<void>;

/** The checker puts here at its start what a minute is. It cannot be sent, as a configuration holds functions. */
export const minuteOf: { run?: Run } = {};

/** For the way there and back. */
const GRACE = 1000;

/**
 * Runs a minute, or asks what it is told to ask. Cloudflare runs it as a Durable Object: only these can be told where to be, and they get 30 seconds of
 * computing time, where a scheduled Worker on the free plan gets 10 milliseconds. It keeps nothing, and nobody but the checker can reach it.
 */
export class Elsewhere {
    /** Marks our own answer for "nothing came", or it could not be told from Cloudflare failing to run this. */
    public static readonly SILENT = "x-plainstatus-silent";

    /** Tells it how many milliseconds a part may take. */
    public static readonly TIMEOUT = "x-plainstatus-timeout";

    /** Tells it to run a minute, and which one. */
    public static readonly TIME = "x-plainstatus-time";

    readonly #env: Record<string, unknown>;

    public constructor(_state: unknown, env: Record<string, unknown>) {
        this.#env = env;
    }

    async #runMinute(time: number): Promise<Response> {
        if (!minuteOf.run) {
            throw new Error("there is no checker");
        }

        try {
            await minuteOf.run(this.#env, time);

            return new Response(null, { status: 204 });
        } catch (error) {
            // An error of the run is an answer. Thrown, it would look like Cloudflare failing to run this.
            return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
        }
    }

    public async fetch(request: Request): Promise<Response> {
        const time = request.headers.get(Elsewhere.TIME);

        if (time !== null) {
            return await this.#runMinute(Number(time));
        }

        const headers = new Headers(request.headers);

        headers.delete(Elsewhere.TIMEOUT);

        try {
            return await fetch(new Request(request, { headers }), { signal: AbortSignal.timeout(Number(request.headers.get(Elsewhere.TIMEOUT))) });
        } catch {
            return new Response(null, { headers: { [Elsewhere.SILENT]: "1" }, status: 502 });
        }
    }
}

/**
 * Runs a minute there. Without the binding `ELSEWHERE`, or when Cloudflare cannot run it, it runs here, which is safe at any point: a minute that was
 * begun there is not begun again.
 */
export const runElsewhere = async (env: Record<string, unknown>, time: number, runHere: Run): Promise<void> => {
    const namespace = namespaceOf(env);

    if (!namespace) {
        await runHere(env, time);

        return;
    }

    const [place] = placesOf(time);
    let response: Response;

    try {
        response = await stubOf(namespace, place).fetch("https://plainstatus/", { headers: { [Elsewhere.TIME]: String(time) } });
    } catch (error) {
        // eslint-disable-next-line no-console -- the Worker's log is where this is read.
        console.error(`The Durable Object did not run this minute: ${error instanceof Error ? error.message : String(error)}`);
        await runHere(env, time);

        return;
    }

    if (!response.ok) {
        throw new Error(await response.text());
    }
};

/** Asks from there. When Cloudflare cannot run it, the second look comes from here, as it does without the binding `ELSEWHERE`. */
export const fetchElsewhere = (env: Record<string, unknown>, send: Io["fetch"], { now, timeout }: { now: number; timeout: number }): Io["fetch"] => {
    const namespace = namespaceOf(env);

    if (!namespace) {
        return send;
    }

    const [, place] = placesOf(now);

    return async (url, init) => {
        const headers = new Headers(init.headers);
        // It gives up there at the time a part has, and we wait a little longer. So when nothing came back, it was not the part that took so long.
        const signal = AbortSignal.timeout(timeout + GRACE);
        let response: Response;

        headers.set(Elsewhere.TIMEOUT, String(Math.round(timeout)));

        try {
            response = await stubOf(namespace, place).fetch(url, { ...init, headers, signal });
        } catch {
            if (signal.aborted) {
                throw new CannotSay("unclear", "the second look from elsewhere did not come back");
            }

            return await send(url, init);
        }

        if (response.headers.has(Elsewhere.SILENT)) {
            throw new Error("no answer there either");
        }

        return response;
    };
};
