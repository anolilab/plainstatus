/** Who tells the owner of a page about new versions, with a pull request. */
import { join } from "node:path";

import type { Tools } from "./terminal.ts";

export type Updates = "dependabot" | "none" | "renovate";

/** What each of them reads. The template has both, and a new folder gets one or none. */
export const UPDATES_FILES = { dependabot: join(".github", "dependabot.yml"), renovate: "renovate.json" };

const CHOICES: Updates[] = ["dependabot", "renovate", "none"];

const QUESTION = "Who tells you about new versions? dependabot (built into GitHub), renovate (an App you install) or none";

/** The first letter is enough. */
const updatesFrom = (answer: string): Updates | undefined => {
    const typed = answer.trim().toLowerCase();

    return typed === "" ? undefined : CHOICES.find((choice) => choice.startsWith(typed));
};

/** Asks until it understands the answer. Where nobody can answer, it is what every repository on GitHub has. */
export const chooseUpdates = async (given: string | undefined, ask?: Tools["ask"]): Promise<Updates> => {
    if (given !== undefined) {
        const updates = updatesFrom(given);

        if (updates === undefined) {
            throw new Error(`--updates is dependabot, renovate or none, and not "${given}"`);
        }

        return updates;
    }

    for (;;) {
        const updates = updatesFrom(ask ? await ask(QUESTION, "dependabot") : "dependabot");

        if (updates !== undefined) {
            return updates;
        }
    }
};

/** Renovate comes from outside of GitHub, so its file alone does nothing. */
export const renovateHint = (repository: string): string => `Renovate starts once its App may see ${repository}: https://github.com/apps/renovate`;
