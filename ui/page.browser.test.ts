/** The built page in a real browser, against the demo: `pnpm test:browser`. `SHOTS=<folder>` keeps a picture of each. */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { AxeBuilder } from "@axe-core/playwright";
import type { Browser } from "playwright";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEMO = "http://localhost:4321";
const running = {} as { browser: Browser; demo: ChildProcess };

beforeAll(async () => {
    running.demo = spawn(process.execPath, [join(import.meta.dirname, "../scripts/demo.ts")], { stdio: ["ignore", "pipe", "inherit"] });
    running.browser = await chromium.launch();

    // It says its address when it listens.
    if (running.demo.stdout) {
        await once(running.demo.stdout, "data");
    }
});

afterAll(async () => {
    await running.browser.close();
    running.demo.kill();
});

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

        const { violations } = await new AxeBuilder({ page }).analyze();

        expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ""}`)).toEqual([]);
        expect(await page.evaluate("document.documentElement.scrollWidth - innerWidth")).toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
        expect(strangers).toEqual([]);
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
