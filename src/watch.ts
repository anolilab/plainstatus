/** Looks whether the checker still checks. It runs on GitHub, as nobody can tell from within that they have stopped. */
import type { PageConfig } from "./config.ts";
import type { PublicStatus } from "./rules.ts";

const API = "https://api.github.com";
const SILENT_AFTER = 15 * 60_000;
const TRIES = 3;
const WAIT = 20_000;
/** The page takes issues of the checker's App only by its own marker, so this one never appears there. */
const MARKER = "<!-- plainstatus-watch -->";

export interface WatchIo {
    fetch: (url: string, init?: RequestInit) => Promise<Response>;
    now: () => number;
    wait: (ms: number) => Promise<void>;
}

interface Issue {
    body: string | null;
    number: number;
    user: { type: string } | null;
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

        return io.now() - Date.parse(checkedAt) > SILENT_AFTER ? `The last check was at ${checkedAt}.` : undefined;
    } catch {
        return "The checker does not answer.";
    }
};

/** Says what it did. */
export const watch = async (page: PageConfig & { checker: string; repository: string }, token: string, io: WatchIo): Promise<string> => {
    const address = new URL(`${page.id}.json`, page.checker.endsWith("/") ? page.checker : `${page.checker}/`).href;
    let trouble = await askChecker(address, io);

    for (let tries = 1; trouble !== undefined && tries < TRIES; tries++) {
        await io.wait(WAIT);
        trouble = await askChecker(address, io);
    }

    const call = async <T>(method: string, path: string, body?: Record<string, string>): Promise<T> => {
        const response = await io.fetch(`${API}/repos/${page.repository}/issues${path}`, {
            body: body && JSON.stringify(body),
            headers: {
                accept: "application/vnd.github+json",
                authorization: `Bearer ${token}`,
                "user-agent": "plainstatus",
                "x-github-api-version": "2022-11-28",
            },
            method,
        });

        if (!response.ok) {
            throw new Error(`GitHub answered ${String(response.status)} to ${method}`);
        }

        return (await response.json()) as T;
    };

    const issues = await call<Issue[]>("GET", "?state=open&per_page=100");
    const open = issues.find(({ body, user }) => user?.type === "Bot" && body?.includes(MARKER));

    if (trouble === undefined) {
        if (open) {
            await call("PATCH", `/${String(open.number)}`, { state: "closed", state_reason: "completed" });
        }

        return "The checks run.";
    }

    if (!open) {
        await call("POST", "", {
            body: `${trouble} The page now says that it cannot check.\n\nLook at the Worker's log in Cloudflare, and whether its schedule still runs. This issue closes by itself. It is not on the page.\n\n${MARKER}`,
            title: "The checks have stopped",
        });
    }

    return trouble;
};
