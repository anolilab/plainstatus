/** Looks whether the checker still checks. It runs on GitHub, as nobody can tell from within that they have stopped. */
import type { ResolvedPage } from "./config.ts";
import type { IssueAnswer } from "./github.ts";
import { askGitHub, readAll } from "./github.ts";
import { MINUTE } from "./limits.ts";
import type { PublicStatus } from "./rules.ts";

/** Longer than the page waits: this one opens an issue. */
const ALARM_AFTER = 15 * MINUTE;
const TRIES = 3;
const WAIT = 20_000;
/** The page takes issues of the checker's App only by its own marker, so this one never appears there. */
const MARKER = "<!-- plainstatus-watch -->";

export interface WatchIo {
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    now: () => number;
    wait: (ms: number) => Promise<void>;
}

/** Undefined when all is well, else what is wrong, in words. */
const askChecker = async (address: string, io: WatchIo): Promise<string | undefined> => {
    try {
        const response = await io.fetch(address, { signal: AbortSignal.timeout(10_000) });

        if (!response.ok) {
            return `The checker answers ${String(response.status)}.`;
        }

        const { checkedAt } = (await response.json()) as PublicStatus;

        if (checkedAt === null) {
            return "The checker has not checked anything yet.";
        }

        return io.now() - Date.parse(checkedAt) > ALARM_AFTER ? `The last check was at ${checkedAt}.` : undefined;
    } catch {
        return "The checker does not answer.";
    }
};

/** Says what it did. */
export const watch = async (page: Required<Pick<ResolvedPage, "answer" | "posts">>, token: string, io: WatchIo): Promise<string> => {
    let trouble = await askChecker(page.answer, io);

    for (let tries = 1; trouble !== undefined && tries < TRIES; tries++) {
        await io.wait(WAIT);
        trouble = await askChecker(page.answer, io);
    }

    const issues = `/repos/${page.posts.repository}/issues`;
    const all = await readAll<IssueAnswer>(`${issues}?state=open`, token, io.fetch);
    const open = all.find(({ body, user }) => user?.type === "Bot" && body?.includes(MARKER));

    if (trouble === undefined) {
        if (open) {
            await askGitHub(io.fetch, {
                body: { state: "closed", state_reason: "completed" },
                method: "PATCH",
                path: `${issues}/${String(open.number)}`,
                token,
            });
        }

        return "The checks run.";
    }

    if (!open) {
        await askGitHub(io.fetch, {
            body: {
                body: `${trouble} The page now says that it cannot check.\n\nLook at the Worker's log in Cloudflare, and whether its schedule still runs. This issue closes by itself. It is not on the page.\n\n${MARKER}`,
                title: "The checks have stopped",
            },
            method: "POST",
            path: issues,
            token,
        });
    }

    return trouble;
};
