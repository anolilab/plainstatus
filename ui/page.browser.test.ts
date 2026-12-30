/** The built page in a real browser, against the demo: `pnpm test:browser`. `ENGINE=firefox` or `webkit` for the others, `SHOTS=<folder>` for pictures. */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { AxeBuilder } from "@axe-core/playwright";
import type { Browser } from "playwright";
import { chromium, firefox, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEMO = "http://localhost:4321";
const ENGINES = { chromium, firefox, webkit };
const ENGINE = (process.env["ENGINE"] ?? "chromium") as keyof typeof ENGINES;
const running = {} as { browser: Browser; demo: ChildProcess };

beforeAll(async () => {
    running.demo = spawn(process.execPath, [join(import.meta.dirname, "../scripts/demo.ts")], { stdio: ["ignore", "pipe", "inherit"] });
    running.browser = await ENGINES[ENGINE].launch();

    // It says its address when it listens.
    if (running.demo.stdout) {
        await once(running.demo.stdout, "data");
    }
});

afterAll(async () => {
    await running.browser.close();
    running.demo.kill();
});

const MESSAGES = /^Messages, /u;
const BAD_DAY = /^Chats and account, .*: Down 18/u;
const WHAT_WAS = /Down: 18.minutes.*Sign-in failed for some people/u;
const NOTHING_LOADED_FROM = /^(?!http:\/\/localhost:4321\/)/u;

describe("the page", () => {
    it.each([
        ["works", 1440, "light", "Example works."],
        ["works", 390, "dark", "Example works."],
        ["slow", 1100, "light", "AI answers are slow."],
        ["slow", 320, "dark", "AI answers are slow."],
        ["down", 768, "dark", "Reading documents: not working."],
        ["planned", 1100, "light", "Planned work: Database."],
        ["planned", 320, "light", "Planned work: Database."],
        ["silent", 1100, "light", "We cannot check Example right now."],
        ["unknown", 390, "light", "We cannot check every part right now."],
        ["groups", 1920, "light", "Preview (Files): slow."],
        ["groups", 390, "dark", "Preview (Files): slow."],
        ["groups", 320, "light", "Preview (Files): slow."],
        ["new", 768, "light", "Example works."],
        ["german", 390, "dark", "AI answers are slow."],
        ["works/archive.html", 390, "light", "Everything that happened"],
    ] as const)("%s at %d px, %s", async (path, width, colorScheme, title) => {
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
            if (NOTHING_LOADED_FROM.test(request.url())) {
                strangers.push(request.url());
            }
        });

        await page.goto(`${DEMO}/${path.includes(".") ? path : `${path}/`}`);
        await page.getByRole("heading", { level: 1, name: title }).waitFor();

        if (process.env["SHOTS"]) {
            await page.screenshot({ fullPage: true, path: join(process.env["SHOTS"], `${path.replaceAll(/\W/gu, "-")}-${String(width)}-${colorScheme}.png`) });
        }

        expect(await page.locator("link[rel=icon]").getAttribute("href")).toContain("data:image/svg");

        const { violations } = await new AxeBuilder({ page }).analyze();

        expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ""}`)).toEqual([]);
        expect(await page.evaluate("document.documentElement.scrollWidth - innerWidth")).toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
        expect(strangers).toEqual([]);
        await context.close();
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
            expect(await page.evaluate("document.documentElement.scrollWidth - innerWidth")).toBeLessThanOrEqual(0);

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
            await context.close();
        });

        it("shows the bad days of its parts while it is closed, by name", async () => {
            const { context, page } = await openPage();

            await page.getByRole("button", { name: MESSAGES }).hover();
            expect(await page.locator("[data-card]").textContent()).toContain("On the phone: down, 1\u{A0}hour 35\u{A0}minutes");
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
        await page.getByRole("button", { name: "Follow the feed" }).click();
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
