import { describe, expect, it } from "vitest";

import type { AppOptions, NewApp } from "./github-app.ts";
import { createApp } from "./github-app.ts";

const APP: NewApp = { id: 42, pem: "the key", slug: "example-status" };
const ACTION = /action="([^"]+)"/u;
const HIDDEN = /name="manifest" value="([^"]+)"/u;
const page = { name: "Example & a very long name for a product", owner: "octocat", url: "https://status.example.com/" };

const make = async (
    browser: (address: string) => Promise<void>,
    over: Partial<AppOptions> = {},
    save: (app: NewApp) => Promise<void> = async () => undefined,
) => await createApp(page, save, { fetch: async () => Response.json(APP), isOrganization: false, open: browser, timeout: 2000, ...over });

const formAt = async (address: string) => {
    const html = await (await fetch(address)).text();

    return {
        manifest: JSON.parse((HIDDEN.exec(html)?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&")) as Record<string, unknown>,
        target: new URL(ACTION.exec(html)?.[1] ?? ""),
    };
};

describe("a new App", () => {
    it("may write issues and nothing else, and is saved before the browser goes on", async () => {
        const order: string[] = [];
        const app = await make(
            async (address) => {
                const { manifest, target } = await formAt(address);

                expect(manifest).toMatchObject({
                    default_permissions: { issues: "write" },
                    name: "Example & a very long name for a p",
                    public: false,
                    redirect_url: `${address}done`,
                });
                expect(target.origin + target.pathname).toBe("https://github.com/settings/apps/new");

                const response = await fetch(`${address}done?code=1&state=${target.searchParams.get("state") ?? ""}`, { redirect: "manual" });

                order.push(response.headers.get("location") ?? "");
            },
            {},
            async ({ pem }) => {
                order.push(pem);
            },
        );

        expect(app).toEqual(APP);
        await expect.poll(() => order).toEqual(["the key", "https://github.com/apps/example-status/installations/new"]);
    });

    it("belongs to the organization when the repository does", async () => {
        await make(
            async (address) => {
                const { target } = await formAt(address);

                expect(target.pathname).toBe("/organizations/octocat/settings/apps/new");
                await fetch(`${address}done?code=1&state=${target.searchParams.get("state") ?? ""}`, { redirect: "manual" });
            },
            { isOrganization: true },
        );
    });

    it("is not taken from another page in the browser", async () => {
        const statuses: number[] = [];
        const saved: NewApp[] = [];

        await expect(
            make(
                async (address) => {
                    statuses.push((await fetch(`${address}done?code=1&state=guessed`)).status, (await fetch(`${address}done?code=1`)).status);
                },
                { timeout: 1000 },
                async (app) => {
                    saved.push(app);
                },
            ),
        ).rejects.toThrow("Nobody made the App in the browser");
        expect(statuses).toEqual([404, 404]);
        expect(saved).toEqual([]);
    });

    it("says when its key could not be stored, as nobody sees it again", async () => {
        const failing = make(
            async (address) => {
                const { target } = await formAt(address);

                await fetch(`${address}done?code=1&state=${target.searchParams.get("state") ?? ""}`, { redirect: "manual" });
            },
            {},
            async () => {
                throw new Error("no storage");
            },
        );

        await expect(failing).rejects.toThrow("no storage First delete the App, as its key is lost: https://github.com/settings/apps/example-status/advanced");
    });
});
