/** A second look from another place, before a part is called down. What does not answer here may answer everywhere else. */
import { CannotSay } from "./cannot-say.ts";
import type { Io } from "./checks.ts";
import { MINUTE } from "./limits.ts";

/** In turn, a minute each: a part is down after three failed minutes, so both of them looked by then. */
const PLACES = ["weur", "enam"] as const;

/** For the way there and back. */
const GRACE = 1000;

/**
 * Asks what it is told to ask. Cloudflare runs it as a Durable Object, as only these can be told where to be. It keeps nothing, and nobody but the
 * checker can reach it.
 */
export class Elsewhere {
    /** Marks our own answer for "nothing came", or it could not be told from Cloudflare failing to run this. */
    public static readonly SILENT = "x-plainstatus-silent";

    /** Tells it how many milliseconds a part may take. */
    public static readonly TIMEOUT = "x-plainstatus-timeout";

    // eslint-disable-next-line class-methods-use-this -- Cloudflare calls it on an instance.
    public async fetch(request: Request): Promise<Response> {
        const headers = new Headers(request.headers);

        headers.delete(Elsewhere.TIMEOUT);

        try {
            return await fetch(new Request(request, { headers }), { signal: AbortSignal.timeout(Number(request.headers.get(Elsewhere.TIMEOUT))) });
        } catch {
            return new Response(null, { headers: { [Elsewhere.SILENT]: "1" }, status: 502 });
        }
    }
}

/** Asks from there. When Cloudflare cannot run it, the second look comes from here, as it does without the binding `ELSEWHERE`. */
export const fetchElsewhere = (env: Record<string, unknown>, send: Io["fetch"], { now, timeout }: { now: number; timeout: number }): Io["fetch"] => {
    const namespace = env["ELSEWHERE"] as DurableObjectNamespace | undefined;

    if (!namespace) {
        return send;
    }

    const place = PLACES[Math.floor(now / MINUTE) % PLACES.length] ?? PLACES[0];

    return async (url, init) => {
        const headers = new Headers(init.headers);
        // It gives up there at the time a part has, and we wait a little longer. So when nothing came back, it was not the part that took so long.
        const signal = AbortSignal.timeout(timeout + GRACE);
        let response: Response;

        headers.set(Elsewhere.TIMEOUT, String(Math.round(timeout)));

        try {
            // A new one each time: one that failed once stays broken.
            response = await namespace.get(namespace.idFromName(place), { locationHint: place }).fetch(url, { ...init, headers, signal });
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
