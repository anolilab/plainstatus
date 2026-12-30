/** A second look from another place, before a part is called down. What does not answer here may answer everywhere else. */
import type { Io } from "./checks.ts";
import { MINUTE } from "./limits.ts";

/** In turn, a minute each: a part is down after three failed minutes, so both of them looked by then. */
const PLACES = ["weur", "enam"] as const;

/**
 * Asks what it is told to ask. Cloudflare runs it as a Durable Object, as only these can be told where to be. It keeps nothing, and nobody but the
 * checker can reach it.
 */
export class Elsewhere {
    /** Marks our own answer for "nothing came", or it could not be told from Cloudflare failing to run this. */
    public static readonly SILENT = "x-plainstatus-silent";

    // eslint-disable-next-line class-methods-use-this -- Cloudflare calls it on an instance.
    public async fetch(request: Request): Promise<Response> {
        try {
            return await fetch(request);
        } catch {
            return new Response(null, { headers: { [Elsewhere.SILENT]: "1" }, status: 502 });
        }
    }
}

/** Asks from there. When Cloudflare cannot run it, the second look comes from here, as it does without the binding `ELSEWHERE`. */
export const fetchElsewhere = (env: Record<string, unknown>, send: Io["fetch"], now: number): Io["fetch"] => {
    const namespace = env["ELSEWHERE"] as DurableObjectNamespace | undefined;

    if (!namespace) {
        return send;
    }

    const place = PLACES[Math.floor(now / MINUTE) % PLACES.length] ?? PLACES[0];

    return async (url, init) => {
        let response: Response;

        try {
            // A new one each time: one that failed once stays broken.
            response = await namespace.get(namespace.idFromName(place), { locationHint: place }).fetch(url, init);
        } catch (error) {
            if (init.signal?.aborted) {
                throw error;
            }

            return await send(url, init);
        }

        if (response.headers.has(Elsewhere.SILENT)) {
            throw new Error("no answer there either");
        }

        return response;
    };
};
