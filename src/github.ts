/** The few calls of GitHub's API that the checker, the page's build and the guard make. */
import type { Io } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";

const API = "https://api.github.com";
const PER_PAGE = 100;
const TIMEOUT_MS = 10_000;

interface User {
    login: string;
    type: string;
}

export interface IssueAnswer {
    body: string | null;
    closed_at: string | null;
    created_at: string;
    labels?: { name: string }[];
    number: number;
    pull_request?: unknown;
    state: "closed" | "open";
    state_reason?: string | null;
    title: string;
    user: User | null;
}

export interface CommentAnswer {
    body: string | null;
    created_at: string;
    issue_url: string;
    user: User | null;
}

interface Request {
    body?: object;
    method?: "GET" | "PATCH" | "POST";
    path: string;
    timeout?: number;
    token?: string;
}

export const callGitHub = async (send: Io["fetch"], { body, method = "GET", path, timeout = TIMEOUT_MS, token }: Request): Promise<Response> =>
    await send(`${API}${path}`, {
        body: body && JSON.stringify(body),
        headers: {
            accept: "application/vnd.github+json",
            "user-agent": USER_AGENT,
            "x-github-api-version": "2022-11-28",
            ...(token && { authorization: `Bearer ${token}` }),
        },
        method,
        signal: AbortSignal.timeout(timeout),
    });

/** The answer, or an error that says what was asked. */
export const askGitHub = async <T>(send: Io["fetch"], request: Request): Promise<T> => {
    const response = await callGitHub(send, request);

    if (!response.ok) {
        throw new Error(`GitHub answered ${String(response.status)} to ${request.method ?? "GET"} ${request.path}`);
    }

    return (await response.json()) as T;
};

/** Every page of a list. */
export const readAll = async <T>(path: string, token: string | undefined, send: Io["fetch"]): Promise<T[]> => {
    const entries: T[] = [];

    for (let page = 1; ; page++) {
        const found = await askGitHub<T[]>(send, {
            path: `${path}${path.includes("?") ? "&" : "?"}per_page=${String(PER_PAGE)}&page=${String(page)}`,
            token,
        });

        entries.push(...found);

        if (found.length < PER_PAGE) {
            return entries;
        }
    }
};

export const readIssues = async (
    repository: string,
    token: string | undefined,
    send: Io["fetch"] = fetch,
): Promise<{ comments: CommentAnswer[]; issues: IssueAnswer[] }> => {
    const [issues, comments] = await Promise.all([
        readAll<IssueAnswer>(`/repos/${repository}/issues?state=all`, token, send),
        readAll<CommentAnswer>(`/repos/${repository}/issues/comments`, token, send),
    ]);

    return { comments, issues };
};
