/** Makes the App that opens the posts, with two clicks in the browser. GitHub hands the key to this computer, and it goes to Cloudflare from here. */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import type { ResolvedPage } from "./config.ts";
import { escapeMarkup } from "./escape.ts";
import { askGitHub } from "./github.ts";

const LONGEST_NAME = 34;

export interface NewApp {
    id: number;
    pem: string;
    slug: string;
}

export interface AppOptions {
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    isOrganization: boolean;
    open: (address: string) => Promise<void>;
    /** Gives up after this long. */
    timeout: number;
}

const manifestOf = ({ name, url }: Pick<ResolvedPage, "name" | "url">, redirect: string): string =>
    JSON.stringify({
        default_permissions: { issues: "write" },
        description: "Opens and closes the posts of a status page.",
        // It listens to nothing.
        hook_attributes: { active: false, url },
        name: `${name} Status`.slice(0, LONGEST_NAME),
        public: false,
        redirect_url: redirect,
        url,
    });

/** `save` gets the App as soon as it exists: GitHub shows its key once. After that the browser goes on to the place where it is installed. */
export const createApp = async (
    page: Pick<ResolvedPage, "name" | "url"> & { owner: string },
    save: (app: NewApp) => Promise<void>,
    { fetch: send, isOrganization, open, timeout }: AppOptions,
): Promise<NewApp> => {
    const state = randomBytes(16).toString("hex");
    const { promise, reject, resolve } = Promise.withResolvers<NewApp>();
    const settings = `https://github.com/${isOrganization ? `organizations/${page.owner}/` : ""}settings/apps`;

    const server = createServer(async (request, response) => {
        const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
        const { port } = server.address() as AddressInfo;

        if (pathname === "/") {
            // GitHub takes the form from a browser only, where the person is signed in.
            response.setHeader("content-type", "text/html; charset=utf-8");
            response.end(
                `<!doctype html><title>plainstatus</title><form action="${settings}/new?state=${state}" method="post"><input type="hidden" name="manifest" value="${escapeMarkup(
                    manifestOf(page, `http://localhost:${String(port)}/done`),
                )}"><button>Go on to GitHub</button></form><script>document.forms[0].submit()</script>`,
            );

            return;
        }

        const code = searchParams.get("code");

        // Another page in the same browser could send a code of its own.
        if (pathname !== "/done" || !code || searchParams.get("state") !== state) {
            response.writeHead(404).end();

            return;
        }

        try {
            const app = await askGitHub<NewApp>(send, { method: "POST", path: `/app-manifests/${encodeURIComponent(code)}/conversions` });

            try {
                await save(app);
            } catch (error) {
                throw new Error(`${error instanceof Error ? error.message : ""} First delete the App, as its key is lost: ${settings}/${app.slug}/advanced`, {
                    cause: error,
                });
            }

            response.writeHead(302, { location: `https://github.com/apps/${app.slug}/installations/new` }).end();
            resolve(app);
        } catch (error) {
            response.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end("That did not work. The terminal says why.");
            reject(error);
        }
    });
    const timer = setTimeout(() => {
        reject(new Error("Nobody made the App in the browser"));
    }, timeout);

    // Only this computer can reach it.
    server.listen(0, "127.0.0.1", async () => {
        try {
            await open(`http://localhost:${String((server.address() as AddressInfo).port)}/`);
        } catch (error) {
            reject(error);
        }
    });

    try {
        return await promise;
    } finally {
        clearTimeout(timer);
        server.close();
    }
};
