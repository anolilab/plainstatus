/** The built page in a real browser, against the demo: `pnpm test:browser`. `ENGINE=firefox` or `webkit` for the others, `SHOTS=<folder>` for pictures. */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { AxeBuilder } from "@axe-core/playwright";
import type { Browser, Page, Request } from "playwright";
import { chromium, firefox, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PublicState } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import { signFor } from "./dot.ts";

const ENGINES = { chromium, firefox, webkit };
const ENGINE = (process.env["ENGINE"] ?? "chromium") as keyof typeof ENGINES;
const PORT = String(4331 + Object.keys(ENGINES).indexOf(ENGINE));
const DEMO = `http://localhost:${PORT}`;
const running = {} as { browser: Browser; demo: ChildProcess };

beforeAll(async () => {
    running.demo = spawn(process.execPath, [join(import.meta.dirname, "../scripts/demo.ts")], {
        env: { ...process.env, PORT },
        stdio: ["ignore", "pipe", "inherit"],
    });
    running.browser = await ENGINES[ENGINE].launch();

    // It says its address when it listens.
    if (running.demo.stdout) {
        const [first] = (await Promise.race([once(running.demo.stdout, "data"), once(running.demo, "exit")])) as unknown[];

        expect(String(first), "the demo stopped, its error stands above").toContain(DEMO);
    }
});

afterAll(async () => {
    await running.browser.close();
    running.demo.kill();
});

/** Of the dot in the tab. */
const COLOR_OF: Record<PublicState, string> = { down: "%23dc2626", planned: "%2371717a", slow: "%23ea8a00", unknown: "%2371717a", works: "%23059669" };
const MESSAGES = /^Messages, /u;
const BAD_DAY = /^Chats and account, .*: Down 18/u;
const WHAT_WAS = /Down: 18.minutes.*Sign-in failed for some people/u;

describe("the page", () => {
    it.each<[path: string, width: number, colorScheme: "dark" | "light", title: string, tone: PublicState]>([
        ["works", 1440, "light", "Example works.", "works"],
        ["works", 390, "dark", "Example works.", "works"],
        ["slow", 1100, "light", "AI answers are slow.", "slow"],
        ["slow", 320, "dark", "AI answers are slow.", "slow"],
        ["down", 768, "dark", "Reading documents: not working.", "down"],
        ["planned", 1100, "light", "Planned work: Database.", "planned"],
        ["planned", 320, "light", "Planned work: Database.", "planned"],
        ["silent", 1100, "light", "We cannot check Example right now.", "unknown"],
        ["unknown", 390, "light", "We cannot check every part right now.", "unknown"],
        ["groups", 1920, "light", "Preview (Files): slow.", "slow"],
        ["groups", 390, "dark", "Preview (Files): slow.", "slow"],
        ["groups", 320, "light", "Preview (Files): slow.", "slow"],
        ["note", 390, "light", "Example works.", "works"],
        ["supplier", 390, "dark", "AI models: slow.", "slow"],
        ["brand", 390, "light", "AI answers are slow.", "slow"],
        ["brand", 1100, "dark", "AI answers are slow.", "slow"],
        ["dark", 390, "light", "Example works.", "works"],
        ["first", 390, "dark", "We have no result for Example yet.", "unknown"],
        ["new", 768, "light", "Example works.", "works"],
        ["works/archive.html", 390, "light", "Everything that happened", "unknown"],
        // The longest words have the least room.
        ...Object.keys(TEXTS)
            .filter((language) => language !== "en")
            .map((language) => [language.toLowerCase(), 320, "dark", "AI answers are slow.", "slow"] as [string, number, "dark", string, "slow"]),
    ])("%s at %d px, %s", async (path, width, colorScheme, title, tone) => {
        const context = await running.browser.newContext({ colorScheme, timezoneId: "America/New_York", viewport: { height: 900, width } });
        const page = await context.newPage();
        const errors: string[] = [];
        const strangers: string[] = [];

        page.on("pageerror", (error) => {
            errors.push(error.message);
        });
        page.on("console", (message) => {
            // The scene without a checker answers 404, which the browser reports itself.
            if (path !== "silent" && message.type() !== "log") {
                errors.push(message.text());
            }
        });
        page.on("request", (request) => {
            if (!request.url().startsWith(`${DEMO}/`)) {
                strangers.push(request.url());
            }
        });

        await page.goto(`${DEMO}/${path.includes(".") ? path : `${path}/`}`);
        await page.getByRole("heading", { level: 1, name: title }).waitFor();

        // The tab says the same.
        await expect.poll(async () => await page.locator("link[rel=icon]").getAttribute("href")).toContain(COLOR_OF[tone]);
        await expect.poll(async () => await page.title()).toContain(title);

        const { violations } = await new AxeBuilder({ page }).analyze();

        expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ""}`)).toEqual([]);
        expect(await page.evaluate('document.querySelector("#page").scrollWidth - innerWidth')).toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
        expect(strangers).toEqual([]);

        // Last: in WebKit a picture brings a style of its own, which the page refuses, as it should.
        if (process.env["SHOTS"]) {
            await page.screenshot({ fullPage: true, path: join(process.env["SHOTS"], `${path.replaceAll(/\W/gu, "-")}-${String(width)}-${colorScheme}.png`) });
        }

        await context.close();
    });

    it("explains a problem with what a service it stands on says, and leads there", async () => {
        const page = await running.browser.newPage();

        await page.goto(`${DEMO}/supplier/`);
        expect(await page.getByRole("link", { name: "The model provider reports a problem of its own." }).getAttribute("href")).toBe(
            "https://status.supplier.example/",
        );
        await page.close();
    });

    it("keeps the one look its owner chose, whatever the visitor's device wants", async () => {
        const page = await running.browser.newPage({ colorScheme: "light" });
        const colorOf = async (path: string): Promise<unknown> => {
            await page.goto(`${DEMO}/${path}/`);

            return await page.evaluate("getComputedStyle(document.body).backgroundColor");
        };

        expect(await colorOf("works")).toBe("rgb(244, 244, 242)");
        expect(await colorOf("dark")).toBe("rgb(14, 15, 17)");
        await page.close();
    });

    it.each([1440, 390])("does not move when the answer comes, at %d px", async (width) => {
        const page = await running.browser.newPage({ viewport: { height: 800, width } });
        const { promise: answered, resolve: release } = Promise.withResolvers<undefined>();
        const placeOf = async (): Promise<unknown> =>
            await page.evaluate('[document.documentElement.scrollHeight, document.querySelector("main section + section").getBoundingClientRect().top]');

        await page.route("**/works.json", async (route) => {
            await answered;
            await route.continue();
        });
        await page.goto(`${DEMO}/works/`);
        await page.getByRole("heading", { level: 1, name: "Example…" }).waitFor();

        const before = await placeOf();

        release(undefined);
        await page.getByRole("heading", { level: 1, name: "Example works." }).waitFor();
        expect(await placeOf()).toEqual(before);
        await page.close();
    });

    it("ends with the footer at the window's edge, also when there is little to read", async () => {
        const page = await running.browser.newPage({ viewport: { height: 1600, width: 1440 } });

        await page.goto(`${DEMO}/new/`);
        await page.getByRole("contentinfo").waitFor();
        expect(
            await page.evaluate(`(() => {
                const { bottom, left, right } = document.querySelector("footer").getBoundingClientRect();

                return [left, right - innerWidth, bottom - innerHeight, document.documentElement.scrollHeight - innerHeight].map((distance) => Math.round(Math.abs(distance)));
            })()`),
        ).toEqual([0, 0, 0, 0]);
        await page.close();
    });

    it("speaks the language the visitor picks, also on the next visit, and tells nobody", async () => {
        const context = await running.browser.newContext({ timezoneId: "UTC" });
        const page = await context.newPage();
        const heading = page.getByRole("heading", { level: 1 });
        const asked: string[] = [];

        page.on("request", (request) => {
            asked.push(new URL(request.url()).pathname);
        });
        await page.goto(`${DEMO}/slow/`);
        await heading.filter({ hasText: "AI answers are slow." }).waitFor();
        expect(asked.filter((path) => path.endsWith("/de.js"))).toEqual([]);

        const { violations } = await new AxeBuilder({ page }).analyze();

        expect(violations.map(({ id }) => id)).toEqual([]);
        await page.getByRole("combobox", { name: "Language" }).selectOption({ label: "Deutsch" });
        await page.getByText("Alles andere funktioniert.").waitFor();
        expect(await page.locator("html").getAttribute("lang")).toBe("de");
        // What the owner wrote is not translated, and says so.
        expect(await heading.locator("[lang]").getAttribute("lang")).toBe("en");
        expect(await context.cookies()).toEqual([]);

        await page.goto(`${DEMO}/slow/archive.html`);
        await page.getByRole("heading", { level: 1, name: "Alles, was war" }).waitFor();
        await expect.poll(async () => await page.title()).toContain("Alles, was war");

        // Back to its own, which has to be remembered as well.
        await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");
        await page.getByRole("heading", { level: 1, name: "Everything that happened" }).waitFor();
        await page.goto(`${DEMO}/slow/`);
        await page.getByText("All else works.").waitFor();
        expect(await page.locator("html").getAttribute("lang")).toBe("en");
        await context.close();
    });

    describe("a tab that stays open", () => {
        const pending = new Set<Request>();
        /** Lets time pass, a minute at a time. The limit for an answer runs on the same clock, so open requests come to their end first. */
        const pass = async (page: Page, minutes: number): Promise<void> => {
            for (let minute = 0; minute < minutes; minute++) {
                await page.clock.runFor(60_000);
                await expect.poll(() => pending.size, { interval: 5 }).toBe(0);
            }
        };
        const openPage = async () => {
            const context = await running.browser.newContext({ timezoneId: "UTC" });
            const page = await context.newPage();
            const checker = { asked: 0, isAlive: true };

            pending.clear();
            page.on("request", (request) => pending.add(request));
            page.on("requestfinished", (request) => pending.delete(request));
            page.on("requestfailed", (request) => pending.delete(request));
            await page.clock.install();
            await page.route("**/works.json", async (route) => {
                checker.asked += 1;

                if (!checker.isAlive) {
                    await route.abort();

                    return;
                }

                const answer = (await (await route.fetch()).json()) as object;

                await route.fulfill({ json: { ...answer, checkedAt: new Date(await page.evaluate("Date.now()")).toISOString() } });
            });
            await page.goto(`${DEMO}/works/`);
            await page.getByRole("heading", { level: 1, name: "Example works." }).waitFor();

            return { checker, context, page };
        };
        const hide = async (page: Page, isHidden: boolean): Promise<void> => {
            await page.evaluate(
                `Object.defineProperty(document, "hidden", { configurable: true, value: ${String(isHidden)} }); document.dispatchEvent(new Event("visibilitychange"))`,
            );
        };

        it("does not keep an old state in the background", async () => {
            const { checker, context, page } = await openPage();

            checker.asked = 0;
            await hide(page, true);
            await pass(page, 11);
            await expect.poll(() => checker.asked).toBe(2);
            expect(await page.title()).toContain("Example works.");

            checker.isAlive = false;
            await pass(page, 16);
            await expect.poll(async () => await page.title()).toContain("We cannot check Example right now.");
            expect(await page.locator("link[rel=icon]").getAttribute("href")).toBe(signFor("unknown"));
            await context.close();
        });

        it("does not blame the product when the visitor has no network", async () => {
            const { checker, context, page } = await openPage();

            checker.isAlive = false;
            await page.evaluate('Object.defineProperty(navigator, "onLine", { configurable: true, value: false })');
            await pass(page, 5);
            expect(await page.getByRole("heading", { level: 1 }).textContent()).toBe("Example works.");
            await pass(page, 9);
            await expect.poll(async () => await page.getByRole("heading", { level: 1 }).textContent()).toBe("You seem to be offline.");
            await context.close();
        });

        it("shows a new post", async () => {
            const { context, page } = await openPage();
            const post = { endsAt: null, kind: "problem", number: 9, parts: [], startsAt: new Date().toISOString(), title: "Letters are late", updates: [] };

            await page.route("**/page.json", async (route) => {
                const { builtAt, data } = (await (await route.fetch()).json()) as { builtAt: number; data: { posts: object[] } };

                await route.fulfill({ json: { builtAt: builtAt + 1, data: { ...data, logo: "data:image/png;base64,new", posts: [post, ...data.posts] } } });
            });
            await pass(page, 5);
            await expect.poll(async () => await page.getByRole("heading", { level: 1 }).textContent()).toBe("Letters are late.");
            // A new logo waits for the next visit: it may not be seen on the colours that are here.
            expect(await page.locator("header img").count()).toBe(0);
            await context.close();
        });
    });

    describe("a day in the bars", () => {
        const openPage = async (options: Parameters<Browser["newContext"]>[0] = {}) => {
            const context = await running.browser.newContext({ timezoneId: "UTC", viewport: { height: 900, width: 1100 }, ...options });
            const page = await context.newPage();

            await page.goto(`${DEMO}/slow/`);

            return { card: page.locator("[data-card]"), context, day: page.getByRole("button", { name: BAD_DAY }), page };
        };

        it("tells what was, for the mouse, and leads to the post", async () => {
            const { card, context, day, page } = await openPage();

            await day.hover();
            expect(await card.textContent()).toMatch(WHAT_WAS);

            if (process.env["SHOTS"]) {
                await page.screenshot({ path: join(process.env["SHOTS"], "day-1100.png") });
            }

            await card.getByRole("link").click();
            expect(page.url()).toContain("#post-3");

            await page.mouse.move(5, 5);
            await expect.poll(async () => await card.count()).toBe(0);
            await context.close();
        });

        it("opens and closes with the keyboard", async () => {
            const { card, context, day, page } = await openPage();

            await day.focus();
            await page.keyboard.press("Enter");
            expect(await day.getAttribute("aria-expanded")).toBe("true");
            // Safari steps over links unless the key is held with Option.
            await page.keyboard.press(ENGINE === "webkit" ? "Alt+Tab" : "Tab");
            expect(await card.locator("a:focus").count()).toBe(1);
            await page.keyboard.press("Escape");
            await expect.poll(async () => await card.count()).toBe(0);
            await context.close();
        });

        it("is found by a finger that lands beside it, and stays on the screen", async () => {
            const { card, context, day, page } = await openPage({ hasTouch: true, viewport: { height: 800, width: 320 } });
            const box = await day.boundingBox();

            await page.touchscreen.tap((box?.x ?? 0) - 12, (box?.y ?? 0) + 10);
            expect(await card.textContent()).toContain("Down: 18");
            expect(await page.evaluate('document.querySelector("#page").scrollWidth - innerWidth')).toBeLessThanOrEqual(0);

            if (process.env["SHOTS"]) {
                await page.screenshot({ path: join(process.env["SHOTS"], "day-320.png") });
            }

            // Far from any link: Safari takes the nearest one for a finger.
            await page.touchscreen.tap(160, 90);
            await expect.poll(async () => await card.count()).toBe(0);
            await context.close();
        });
    });

    describe("a group", () => {
        const openPage = async () => {
            const context = await running.browser.newContext({ timezoneId: "UTC", viewport: { height: 1200, width: 1100 } });
            const page = await context.newPage();

            await page.goto(`${DEMO}/groups/`);
            await page.getByText("Slow: 1 of 3").waitFor();

            return { context, page };
        };

        it("is open when a part in it is in trouble, and stays as the visitor leaves it", async () => {
            const { context, page } = await openPage();

            expect(await page.getByText("Upload", { exact: true }).isVisible()).toBe(true);
            expect(await page.getByText("Webhooks", { exact: true }).isVisible()).toBe(false);

            // The same day stands at the same place in every row.
            const bars = await page.locator("[data-day]:first-child").all();
            const places = await Promise.all(bars.map(async (bar) => (await bar.boundingBox())?.x));

            expect(new Set(places.filter((x) => x !== undefined)).size).toBe(1);

            await page.locator("summary", { hasText: "Files" }).click();
            await page.locator("summary", { hasText: "Messages" }).focus();
            await page.keyboard.press("Enter");

            expect(await page.getByText("Upload", { exact: true }).isVisible()).toBe(false);
            expect(await page.getByText("Webhooks", { exact: true }).isVisible()).toBe(true);

            // The next answer: now something else is in trouble.
            await page.route("**/groups.json", async (route) => {
                const { parts, ...rest } = (await (await route.fetch()).json()) as { parts: { id: string; state: string }[] };

                await route.fulfill({
                    json: {
                        ...rest,
                        parts: parts.map((part) => {
                            return { ...part, state: part.id === "upload" ? "down" : "works" };
                        }),
                    },
                });
            });
            await page.evaluate('dispatchEvent(new Event("online"))');
            await page.getByText("Down: 1 of 3").waitFor();

            expect(await page.getByText("Upload", { exact: true }).isVisible()).toBe(false);
            expect(await page.getByText("Webhooks", { exact: true }).isVisible()).toBe(true);
            await context.close();
        });

        it("shows the bad days of its parts while it is closed, by name", async () => {
            const { context, page } = await openPage();

            await page.getByRole("button", { name: MESSAGES }).hover();
            expect(await page.locator("[data-card]").textContent()).toContain("On the phone: down, 1\u{A0}hour 35\u{A0}minutes");
            await context.close();
        });

        it("leads from the name of a part to where it says", async () => {
            const { context, page } = await openPage();

            expect(await page.getByRole("link", { exact: true, name: "Website" }).getAttribute("href")).toBe("https://example.com");
            expect(await page.getByRole("link", { exact: true, name: "Payments and invoices" }).count()).toBe(0);
            await context.close();
        });

        it("says how the checks work", async () => {
            const { context, page } = await openPage();

            await page.getByText("How do we check?").click();
            expect(await page.getByText("three failed minutes in a row").isVisible()).toBe(true);
            await context.close();
        });
    });

    it("says what to do with the feed, and copies its address", async () => {
        const context = await running.browser.newContext({
            // Only Chromium lets a test read what was copied.
            permissions: ENGINE === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
            viewport: { height: 800, width: 390 },
        });
        const page = await context.newPage();

        await page.goto(`${DEMO}/works/`);
        await page.getByRole("button", { exact: true, name: "Feed" }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Copy" }).first().click();

        if (ENGINE === "chromium") {
            expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`${DEMO}/works/feed.xml`);
        }

        expect(await page.getByRole("dialog").getByText("Copied").isVisible()).toBe(true);
        expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);

        if (process.env["SHOTS"]) {
            await page.screenshot({ path: join(process.env["SHOTS"], "feed-390.png") });
        }

        await page.keyboard.press("Escape");
        expect(await page.getByRole("dialog").isVisible()).toBe(false);
        await context.close();
    });

    it("shows the posts without any script", async () => {
        const context = await running.browser.newContext({ javaScriptEnabled: false });
        const page = await context.newPage();

        await page.goto(`${DEMO}/slow/`);

        expect(await page.getByRole("heading", { level: 1 }).textContent()).toBe("AI answers are slow.");
        expect(await page.getByText("Sign-in failed for some people").count()).toBe(1);
        expect(await page.locator("noscript p").isVisible()).toBe(true);
        await context.close();
    });
});
