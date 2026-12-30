/** What the services a product stands on say about themselves. An explanation under a problem, never a state: what they say does not decide how we are. */
import type { Io, Limit } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";
import type { PageConfig, Reading, Supplier } from "./config.ts";
import { shownParts } from "./config.ts";
import type { PageState, PublicPart, PublicSupplier } from "./rules.ts";

/** They are no part of the check, so they may not take its time. */
const TIMEOUT_MS = 3000;

const isInTrouble = ({ state }: { state: string }): boolean => state === "down" || state === "slow";

const canExplain = ({ parts }: Supplier, troubled: { id: string; state: string }[]): boolean =>
    troubled.some((part) => isInTrouble(part) && (parts?.includes(part.id) ?? true));

/** A word we do not know says nothing. */
const TROUBLE = new Set<unknown>(["critical", "degraded", "down", "major", "minor", "outage", "slow"]);

/** The two ways most of them say it: `{ "status": { "indicator": "minor" } }`, and the `state` of a page like ours. */
const readCommon = (body: unknown): Reading => {
    const { state, status } = body as { state?: unknown; status?: { indicator?: unknown } };

    return TROUBLE.has(state ?? status?.indicator) ? "down" : "works";
};

/** The names of those that say themselves that something is wrong. One that does not answer, or not clearly, said nothing. */
export const askSuppliers = async (page: PageConfig, before: PageState, send: Io["fetch"], limit: Limit): Promise<string[]> => {
    const shown = new Set(shownParts(page).map(({ id }) => id));
    const troubled = before.parts.filter(({ id }) => shown.has(id));
    const answers = await Promise.all(
        (page.suppliers ?? [])
            .filter((supplier) => canExplain(supplier, troubled))
            .map(async ({ name, read = readCommon, url }) => {
                try {
                    const response = await limit(
                        async () => await send(url, { headers: { "user-agent": USER_AGENT }, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) }),
                    );

                    if (!response.ok) {
                        await response.body?.cancel();

                        return [];
                    }

                    return read(await response.json()) === "works" ? [] : [name];
                } catch {
                    return [];
                }
            }),
    );

    return answers.flat();
};

/** Only as long as a part everyone can see is in trouble, and without saying which: a hidden part has no name here. */
export const publicSuppliers = (page: PageConfig, names: string[], parts: PublicPart[]): PublicSupplier[] =>
    (page.suppliers ?? [])
        .filter((supplier) => names.includes(supplier.name) && canExplain(supplier, parts))
        .map(({ home, name }) => {
            return { home, name };
        });
