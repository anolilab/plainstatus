/** Posts are issues of the public repository the page is built from. A GitHub App opens and closes them; it may write issues there and nothing else. */
import { createSign } from "node:crypto";

import type { Io } from "./checks.ts";
import { USER_AGENT } from "./checks.ts";
import type { PageConfig } from "./config.ts";
import type { Incident } from "./rules.ts";
import { TEXTS } from "./texts.ts";

const API = "https://api.github.com";
/** Four calls at most. What the checks found is already kept by then. */
const TIMEOUT_MS = 5000;

interface Issue {
    body: string | null;
    number: number;
    state: "closed" | "open";
    user: { type: string } | null;
}

export interface GitHubApp {
    id: string;
    privateKey: string;
    /** `owner/name` */
    repo: string;
}

/** The App's two secrets and the page's repository together, or undefined: half set up is off. */
export const appOf = ({ GITHUB_APP_ID: id, GITHUB_PRIVATE_KEY: privateKey }: Record<string, unknown>, repo: string | undefined): GitHubApp | undefined =>
    typeof id === "string" && typeof privateKey === "string" && id && privateKey && repo ? { id, privateKey, repo } : undefined;

export const readableTime = ({ language = "en", timeZone = "UTC" }: PageConfig, time: number): string =>
    new Date(time).toLocaleString(language === "en" ? "en-GB" : language, {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "long",
        timeZone,
        timeZoneName: "short",
    });

/** Finds a post again whose number never arrived, and tells the page when it began and about what. */
const markerOf = ({ parts, startedAt }: Incident): string => `<!-- plainstatus:${String(startedAt)} ${parts.join(",")} -->`;
const markerStart = ({ startedAt }: Incident): string => `<!-- plainstatus:${String(startedAt)} `;

export const titleOf = (page: PageConfig, incident: Incident): string => {
    const { post } = TEXTS[page.language ?? "en"];
    const parts = page.parts.filter(({ id }) => incident.parts.includes(id));
    const [only] = parts;

    return only && parts.length === 1 ? (only.problem ?? post.one(only.name)) : post.several(page.name);
};

const textOf = (page: PageConfig, incident: Incident): { body: string; title: string } => {
    const names = page.parts
        .filter(({ id }) => incident.parts.includes(id))
        .map(({ name }) => name)
        .join(", ");

    return {
        body: `${TEXTS[page.language ?? "en"].post.body(readableTime(page, incident.startedAt), names)}\n\n${markerOf(incident)}`,
        title: titleOf(page, incident),
    };
};

const encode = (value: Record<string, number | string>): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Proves that we are the App, for ten minutes. */
const signIn = ({ id, privateKey }: GitHubApp): string => {
    const now = Math.floor(Date.now() / 1000);
    const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ exp: now + 540, iat: now - 60, iss: id })}`;

    return `${claims}.${createSign("RSA-SHA256").update(claims).sign(privateKey, "base64url")}`;
};

/**
 * Brings the oldest unfinished post up to date. Safe to repeat: a post is looked for before it is opened, and its end is one call. An error
 * leaves it for the next minute.
 */
export const updatePosts = async (
    app: GitHubApp,
    page: PageConfig,
    incidents: Incident[],
    send: Io["fetch"],
    save: (incident: Incident) => Promise<void>,
): Promise<void> => {
    const incident = incidents.find(({ endedAt, post }) => (post === "open" ? endedAt !== null : post === "wanted"));

    // One post a minute keeps the run inside its minute.
    if (!incident) {
        return;
    }

    const call = async <T>(token: string, method: string, path: string, body?: Record<string, string | { issues: "write" }>): Promise<T | undefined> => {
        const response = await send(`${API}${path}`, {
            body: body && JSON.stringify(body),
            headers: {
                accept: "application/vnd.github+json",
                authorization: `Bearer ${token}`,
                "user-agent": USER_AGENT,
                "x-github-api-version": "2022-11-28",
            },
            method,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        if (response.status === 404 || response.status === 410) {
            return undefined;
        }

        if (!response.ok) {
            throw new Error(`GitHub answered ${String(response.status)} to ${method}`);
        }

        return await response.json();
    };

    const issues = `/repos/${app.repo}/issues`;
    const proof = signIn(app);
    const installation = await call<{ id: number }>(proof, "GET", `/repos/${app.repo}/installation`);
    const access =
        installation &&
        (await call<{ token: string }>(proof, "POST", `/app/installations/${String(installation.id)}/access_tokens`, { permissions: { issues: "write" } }));

    if (!access) {
        throw new Error("The GitHub App is not installed on the repository");
    }

    const { token } = access;

    if (incident.post === "wanted") {
        // An answer that got lost: the post can be there already. Anyone can write the marker into an issue, but no one else is a bot here.
        const recent = await call<Issue[]>(token, "GET", `${issues}?state=all&per_page=100&since=${new Date(incident.startedAt).toISOString()}`);
        const found = recent?.find(({ body, user }) => user?.type === "Bot" && body?.includes(markerStart(incident)));
        const issue = found ?? (await call<Issue>(token, "POST", issues, textOf(page, incident)));

        if (!issue) {
            throw new Error("The repository takes no issues");
        }

        await save({ ...incident, issue: issue.number, post: "open" });

        return;
    }

    const path = `${issues}/${String(incident.issue)}`;
    const issue = await call<Issue>(token, "GET", path);

    // Closed or deleted by hand: it is the owner's now.
    if (issue?.state === "open" && incident.endedAt !== null) {
        const { duration, post } = TEXTS[page.language ?? "en"];
        const minutes = Math.round((incident.endedAt - incident.startedAt) / 60_000);

        await call(token, "PATCH", path, {
            body: `${issue.body ?? ""}\n\n${post.end(readableTime(page, incident.endedAt), duration(minutes))}\n\n<!-- plainstatus-end:${String(incident.endedAt)} -->`,
            state: "closed",
            state_reason: "completed",
        });
    }

    await save({ ...incident, post: "done" });
};
