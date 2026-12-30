import type { PagePart } from "../src/page.ts";
import type { PublicPart, PublicStatus } from "../src/rules.ts";

/** A part as the page knows it, with what the checker says about it. */
export type LivePart = PagePart & Pick<PublicPart, "days" | "since" | "state">;

/** The page's parts, in its order. The checker is deployed on its own, so it can lack one that is new here: nobody knows how that one is. */
export const joinParts = (parts: PagePart[], status: PublicStatus | undefined): LivePart[] =>
    parts.map((part) => {
        const { days = [], since = null, state = "unknown" } = status?.parts.find(({ id }) => id === part.id) ?? {};

        return { ...part, days, since, state };
    });
