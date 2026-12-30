import type { CommentAnswer, IssueAnswer } from "./issues.ts";

const API = "https://api.github.com";
const PER_PAGE = 100;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const readAll = async <T>(path: string, token: string | undefined, send: Fetch): Promise<T[]> => {
    const entries: T[] = [];

    for (let page = 1; ; page++) {
        const response = await send(`${API}${path}${path.includes("?") ? "&" : "?"}per_page=${String(PER_PAGE)}&page=${String(page)}`, {
            headers: {
                accept: "application/vnd.github+json",
                "user-agent": "plainstatus",
                "x-github-api-version": "2022-11-28",
                ...(token && { authorization: `Bearer ${token}` }),
            },
        });

        if (!response.ok) {
            throw new Error(`GitHub answered ${String(response.status)} to ${path}`);
        }

        const found = (await response.json()) as T[];

        entries.push(...found);

        if (found.length < PER_PAGE) {
            return entries;
        }
    }
};

export const readIssues = async (
    repo: string,
    token: string | undefined,
    send: Fetch = fetch,
): Promise<{ comments: CommentAnswer[]; issues: IssueAnswer[] }> => {
    const [issues, comments] = await Promise.all([
        readAll<IssueAnswer>(`/repos/${repo}/issues?state=all`, token, send),
        readAll<CommentAnswer>(`/repos/${repo}/issues/comments`, token, send),
    ]);

    return { comments, issues };
};
