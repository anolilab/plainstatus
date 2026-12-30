/** Posts are issues of the public repository the page is built from. A GitHub App opens and closes them; it may write issues there and nothing else. */
import { createSign } from "node:crypto";

import type { Io } from "./checks.ts";
import type { ResolvedPage } from "./config.ts";
import type { IssueAnswer } from "./github.ts";
import { askGitHub, callGitHub } from "./github.ts";
import { durationOf, isOver, partsOf, readableTime, titleOf } from "./incident-text.ts";
import { LABEL, startOf, writeEnd, writeStart } from "./marker.ts";
import type { Incident } from "./rules.ts";
import { shouldPost } from "./rules.ts";
import { TEXTS } from "./texts.ts";

/** Four calls at most. What the checks found is already kept by then. */
const TIMEOUT_MS = 5000;

export interface GitHubApp {
    id: string;
    privateKey: string;
    /** `owner/name` */
    repository: string;
}

/** The App's two secrets and the page's repository together, or undefined: half set up is off. */
export const appOf = ({ GITHUB_APP_ID: id, GITHUB_PRIVATE_KEY: privateKey }: Record<string, unknown>, repository: string | undefined): GitHubApp | undefined =>
    typeof id === "string" && typeof privateKey === "string" && id && privateKey && repository ? { id, privateKey, repository } : undefined;

const encode = (value: Record<string, number | string>): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Proves that we are the App, for ten minutes. */
const signIn = ({ id, privateKey }: GitHubApp): string => {
    const now = Math.floor(Date.now() / 1000);
    const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ exp: now + 540, iat: now - 60, iss: id })}`;

    try {
        return `${claims}.${createSign("RSA-SHA256").update(claims).sign(privateKey, "base64url")}`;
    } catch {
        throw new Error("GITHUB_PRIVATE_KEY is not a private key. Store the whole file that GitHub gave you");
    }
};

const isMissing = ({ status }: Response): boolean => status === 404 || status === 410;

/** The number of the App's installation on the repository, or undefined when it is not installed there. */
export const installationOf = async (app: GitHubApp, send: Io["fetch"], proof = signIn(app)): Promise<number | undefined> => {
    const response = await callGitHub(send, { path: `/repos/${app.repository}/installation`, timeout: TIMEOUT_MS, token: proof });

    if (isMissing(response)) {
        return undefined;
    }

    if (!response.ok) {
        throw new Error(`GitHub answered ${String(response.status)} to the App. Do GITHUB_APP_ID and GITHUB_PRIVATE_KEY belong together?`);
    }

    const { id } = (await response.json()) as { id: number };

    return id;
};

/** A token that may write issues in this one repository. */
const tokenFor = async (app: GitHubApp, send: Io["fetch"]): Promise<string> => {
    const proof = signIn(app);
    const id = await installationOf(app, send, proof);

    if (id === undefined) {
        throw new Error(`The GitHub App is not installed on ${app.repository}`);
    }

    const { token } = await askGitHub<{ token: string }>(send, {
        body: { permissions: { issues: "write" } },
        method: "POST",
        path: `/app/installations/${String(id)}/access_tokens`,
        timeout: TIMEOUT_MS,
        token: proof,
    });

    return token;
};

interface Desk {
    issues: string;
    page: ResolvedPage;
    send: Io["fetch"];
    token: string;
}

const openPost = async ({ issues, page, send, token }: Desk, incident: Incident): Promise<Incident> => {
    // An answer that got lost: the post can be there already. Anyone can write the marker into an issue, but no one else is a bot here.
    const recent = await askGitHub<IssueAnswer[]>(send, {
        path: `${issues}?state=all&per_page=100&since=${new Date(incident.startedAt).toISOString()}`,
        timeout: TIMEOUT_MS,
        token,
    });
    const parts = partsOf(page, incident);
    const known = recent.find(({ body, user }) => user?.type === "Bot" && body?.includes(startOf(incident)));

    // Its parts were hidden or taken out before it could open: there is nothing left that it may say.
    if (!known && parts.length === 0) {
        return { ...incident, post: { state: "none" } };
    }

    const { number } =
        known ??
        (await askGitHub<IssueAnswer>(send, {
            body: {
                body: `${TEXTS[page.language].post_body({ parts: parts.map(({ name }) => name).join(", "), since: readableTime(page, incident.startedAt) })}\n\n${writeStart({ ...incident, parts: parts.map(({ id }) => id) })}`,
                labels: [LABEL],
                title: titleOf(page, incident),
            },
            method: "POST",
            path: issues,
            timeout: TIMEOUT_MS,
            token,
        }));

    return { ...incident, post: { issue: number, state: "open" } };
};

const endOf = (page: ResolvedPage, incident: Incident & { endedAt: number }): string => {
    const texts = TEXTS[page.language];
    const since = readableTime(page, incident.endedAt);

    return partsOf(page, incident).length === 0 ? texts.post_gone({ since }) : texts.post_end({ duration: durationOf(page, incident), since });
};

const closePost = async ({ issues, page, send, token }: Desk, incident: Incident & { endedAt: number }, issue: number): Promise<Incident> => {
    const path = `${issues}/${String(issue)}`;
    const response = await callGitHub(send, { path, timeout: TIMEOUT_MS, token });

    if (!response.ok && !isMissing(response)) {
        throw new Error(`GitHub answered ${String(response.status)} to GET ${path}`);
    }

    const post = response.ok ? ((await response.json()) as IssueAnswer) : undefined;

    // Closed or deleted by hand: it is the owner's now.
    if (post?.state === "open") {
        await askGitHub(send, {
            body: {
                body: `${post.body ?? ""}\n\n${endOf(page, incident)}\n\n${writeEnd(incident.endedAt)}`,
                state: "closed",
                state_reason: "completed",
            },
            method: "PATCH",
            path,
            timeout: TIMEOUT_MS,
            token,
        });
    }

    return { ...incident, post: { issue, state: "done" } };
};

/**
 * Brings the oldest unfinished post up to date. Safe to repeat: a post is looked for before it is opened, and its end is one call. An error
 * leaves it for the next minute.
 */
export const updatePosts = async (
    app: GitHubApp,
    page: ResolvedPage,
    incidents: Incident[],
    send: Io["fetch"],
    save: (incident: Incident) => Promise<void>,
): Promise<void> => {
    // One post a minute keeps the run inside its minute.
    const incident = incidents.find((entry) => shouldPost(entry));

    if (!incident) {
        return;
    }

    const desk = { issues: `/repos/${app.repository}/issues`, page, send, token: await tokenFor(app, send) };

    await save(incident.post.state === "open" && isOver(incident) ? await closePost(desk, incident, incident.post.issue) : await openPost(desk, incident));
};
