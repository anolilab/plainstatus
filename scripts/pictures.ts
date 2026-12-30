/**
 * Draws the pictures of the README from `docs/brand/pictures.html`, each one wide (GitHub's column) and narrow (a phone), at twice the size:
 * `pnpm pictures`. It needs `cwebp` (Homebrew and Debian: the package `webp`).
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright";

const root = join(import.meta.dirname, "..");
const WIDTHS = { "": 838, "-narrow": 375 };

// One of the pictures shows the page itself.
const demo = spawn(process.execPath, [join(root, "scripts/demo.ts")], { stdio: ["ignore", "pipe", "inherit"] });

await once(demo.stdout, "data");

const browser = await chromium.launch();

try {
    await Promise.all(
        Object.entries(WIDTHS).map(async ([suffix, width]) => {
            const look = { colorScheme: "light", deviceScaleFactor: 2 } as const;
            const tab = await browser.newPage({ ...look, viewport: { height: 900, width } });

            await tab.goto(pathToFileURL(join(root, "docs/brand/pictures.html")).href, { waitUntil: "networkidle" });

            const frame = tab.locator("#page img");
            const page = await browser.newPage({ ...look, viewport: { height: 640, width: Math.round((await frame.boundingBox())?.width ?? width) } });

            await page.goto("http://localhost:4321/slow/", { waitUntil: "networkidle" });
            await frame.evaluate(
                async (image, source) => {
                    // Drawn before the picture is taken.
                    await Object.assign(image as object as { decode: () => Promise<void> }, { src: source }).decode();
                },
                `data:image/png;base64,${(await page.screenshot()).toString("base64")}`,
            );

            for (const picture of await tab.locator("section").all()) {
                const target = join(root, "docs/images", `${String(await picture.getAttribute("id"))}${suffix}.webp`);

                execFileSync("cwebp", ["-quiet", "-lossless", "-z", "6", "-o", target, "--", "-"], { input: await picture.screenshot() });
            }
        }),
    );
} finally {
    await browser.close();
    demo.kill();
}
