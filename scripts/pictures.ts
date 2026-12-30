/**
 * Draws the pictures of the README from `docs/brand/pictures.html` as SVG, each one wide (GitHub's column) and narrow (a phone): `pnpm pictures`.
 * Light and dark are in the same file, because GitHub drops a `<source>`'s width when another one asks for the theme.
 * It needs `cwebp` for the photo of the page (Homebrew and Debian: the package `webp`).
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright";
import subsetFont from "subset-font";

interface Box {
    fill: string;
    height: number;
    kind: "box" | "outline";
    radius: number;
    width: number;
    x: number;
    y: number;
}

interface Line {
    fill: string;
    font: string;
    kind: "text";
    size: number;
    spacing: number;
    text: string;
    weight: string;
    x: number;
    y: number;
}

type Photo = Omit<Box, "fill" | "kind"> & { kind: "photo" };

interface Picture {
    height: number;
    shapes: (Box | Line | Photo)[];
    width: number;
}

const root = join(import.meta.dirname, "..");
const WIDTHS = { "": 838, "-narrow": 375 };
const THEMES = ["light", "dark"] as const;
const FONTS: Record<string, string> = { Geist: "geist", "Geist Mono": "geist-mono" };

const round = (value: number) => Number(value.toFixed(2));
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** The letters a picture uses travel inside it: an SVG in an `<img>` loads nothing. */
const fontFaces = async (lines: Line[]): Promise<string[]> =>
    await Promise.all(
        [...new Set(lines.map((line) => line.font))].map(async (font) => {
            const file = join(root, `node_modules/@fontsource-variable/${String(FONTS[font])}/files/${String(FONTS[font])}-latin-wght-normal.woff2`);
            const letters = lines.filter((line) => line.font === font).map((line) => line.text);
            const subset = await subsetFont(await readFile(file), letters.join(""), { targetFormat: "woff2" });

            return `@font-face{font-family:"${font}";font-weight:100 900;src:url(data:font/woff2;base64,${subset.toString("base64")})}`;
        }),
    );

const draw = async (light: Picture, dark: Picture, photos: string[]): Promise<string> => {
    const lights: string[] = [];
    const darks: string[] = [];
    const names = new Map<string, string>();

    // One class for each pair of colours.
    const colour = (day: string, night: string): string => {
        const pair = `${day} ${night}`;
        const name = names.get(pair) ?? `c${String(names.size + 1)}`;

        if (!names.has(pair)) {
            names.set(pair, name);
            lights.push(`.${name}{color:${day}}`);

            if (day !== night) {
                darks.push(`.${name}{color:${night}}`);
            }
        }

        return name;
    };

    const body = light.shapes.map((shape, index) => {
        const { x, y } = { x: round(shape.x), y: round(shape.y) };

        if (shape.kind === "text") {
            const spacing = shape.spacing === 0 ? "" : ` letter-spacing="${String(round(shape.spacing))}"`;
            const name = colour(shape.fill, (dark.shapes[index] as Line).fill);

            return `<text class="${name}" x="${String(x)}" y="${String(y)}" font-family="${shape.font}" font-size="${String(shape.size)}" font-weight="${shape.weight}"${spacing}>${escape(shape.text)}</text>`;
        }

        const place = `x="${String(x)}" y="${String(y)}" width="${String(round(shape.width))}" height="${String(round(shape.height))}"`;
        const radius = shape.radius === 0 ? "" : ` rx="${String(shape.radius)}"`;

        if (shape.kind === "photo") {
            darks.push(".light{display:none}.dark{display:inline}");
            lights.push(".dark{display:none}");

            return [
                `<clipPath id="photo"><rect ${place}${radius}/></clipPath>`,
                ...THEMES.map((theme, photo) => `<image class="${theme}" ${place} clip-path="url(#photo)" href="${String(photos[photo])}"/>`),
            ].join("\n");
        }

        const name = colour(shape.fill, (dark.shapes[index] as Box).fill);

        return `<rect class="${name}${shape.kind === "outline" ? " outline" : ""}" ${place}${radius}/>`;
    });

    const lines = light.shapes.filter((shape) => shape.kind === "text");
    const size = `width="${String(light.width)}" height="${String(light.height)}"`;

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${String(light.width)} ${String(light.height)}" fill="currentColor">`,
        "<style>",
        ...(await fontFaces(lines)),
        ".outline{fill:none;stroke:currentColor}",
        ...lights,
        `@media (prefers-color-scheme:dark){${darks.join("")}}`,
        "</style>",
        ...body,
        "</svg>",
        "",
    ].join("\n");
};

// One of the pictures shows the page itself.
const demo = spawn(process.execPath, [join(root, "scripts/demo.ts")], { stdio: ["ignore", "pipe", "inherit"] });

await once(demo.stdout, "data");

const browser = await chromium.launch();

try {
    await Promise.all(
        Object.entries(WIDTHS).map(async ([suffix, width]) => {
            const tab = await browser.newPage({ viewport: { height: 900, width } });

            await tab.goto(pathToFileURL(join(root, "docs/brand/pictures.html")).href, { waitUntil: "networkidle" });

            const frame = await tab.locator("#page img").boundingBox();

            if (!frame) {
                throw new Error("pictures.html has no place for the photo of the page.");
            }

            const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { height: Math.round(frame.height), width: Math.round(frame.width) } });
            const photos: string[] = [];

            await page.goto("http://localhost:4321/slow/", { waitUntil: "networkidle" });

            for (const colorScheme of THEMES) {
                await page.emulateMedia({ colorScheme });

                const photo = execFileSync("cwebp", ["-quiet", "-lossless", "-z", "6", "-o", "-", "--", "-"], { input: await page.screenshot() });

                photos.push(`data:image/webp;base64,${photo.toString("base64")}`);
            }

            for (const id of await tab.locator("section").evaluateAll((sections) => sections.map((section) => (section as unknown as { id: string }).id))) {
                const look = async (colorScheme: (typeof THEMES)[number]): Promise<Picture> => {
                    await tab.emulateMedia({ colorScheme });

                    return await tab.evaluate(`trace(document.querySelector("#${id}"))`);
                };

                await writeFile(join(root, "docs/images", `${id}${suffix}.svg`), await draw(await look("light"), await look("dark"), photos));
            }
        }),
    );
} finally {
    await browser.close();
    demo.kill();
}
