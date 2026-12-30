/** The look of whoever runs the page: reads the files that `brand` names, and turns its colours into a style. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";

import { contrastOf, paletteOf, READABLE, towards } from "./colors.ts";
import type { Brand, BrandColors } from "./config.ts";
import type { PageData } from "./page.ts";

/** The page's own look, for what a brand does not say. */
const OWN = { dark: { background: "#0e0f11", text: "#f4f4f2" }, light: { background: "#f4f4f2", text: "#0e0f11" } };

const PICTURES: Record<string, string> = {
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
};
const STYLE = /<style|\sstyle=/iu;
/** Logo and icon stand inside of every page. */
const LARGEST = 60_000;

/** What the build needs of a brand. */
export interface BrandFiles {
    data: Pick<PageData, "hasCredit" | "icon" | "image" | "logo" | "logoHasName" | "look" | "style">;
    /** Beside the page, by their paths. */
    files: Record<string, string | Uint8Array>;
}

const shortHash = (content: string | Uint8Array): string => createHash("sha256").update(content).digest("hex").slice(0, 8);

const checkContrast = (name: string, color: string, look: "dark" | "light", { background, text }: { background: string; text: string }): void => {
    const contrast = contrastOf(color, background);

    if (contrast < READABLE) {
        // The text itself has nothing to go to but black or white.
        const end = name === "text" ? towardsEnd(background) : text;

        throw new Error(
            `The brand's ${name} ${color} on ${background} (${look}) cannot be read well: its contrast is ${contrast.toFixed(1)}, and people need ${String(READABLE)}. ${towards(color, end, background, READABLE)} would do`,
        );
    }
};

const towardsEnd = (background: string): string => (contrastOf(background, "#000000") > contrastOf(background, "#ffffff") ? "#000000" : "#ffffff");

const lookOf = (look: "dark" | "light", colors: BrandColors = {}, otherAccent?: string): Record<string, string> => {
    const base = { ...OWN[look], ...(colors.background && { background: colors.background }), ...(colors.text && { text: colors.text }) };

    checkContrast("text", base.text, look, base);

    if (colors.accent) {
        checkContrast("accent", colors.accent, look, base);
    }

    // One accent is enough: for the other look it is moved until it can be read there.
    return paletteOf({ ...base, accent: colors.accent ?? (otherAccent && towards(otherAccent, base.text, base.background, READABLE)) });
};

const styleOf = ({ dark, light, look }: Brand, font: string | undefined): string => {
    const lines: string[] = [];

    // One look needs its colours as well: those in `page.css` follow the visitor's device, whatever the page says.
    if (dark || light || look) {
        const [day, night] = [lookOf("light", light, dark?.accent), lookOf("dark", dark, light?.accent)];
        const colors = Object.entries(day).map(([name, color]) => `--color-${name}:light-dark(${color},${night[name] ?? color})`);

        lines.push(`:root{${colors.join(";")}}`);
    }

    if (look) {
        lines.push(`html{color-scheme:${look}}`);
    }

    if (font) {
        lines.push(
            `@font-face{font-family:"Brand";font-display:swap;font-weight:100 900;src:url("${font}") format("woff2")}`,
            ':root{--font-sans:"Brand",system-ui,sans-serif}',
        );
    }

    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
};

const checkSize = (path: string, content: Buffer): void => {
    if (content.length > LARGEST) {
        throw new Error(
            `"${path}" has ${String(Math.round(content.length / 1000))} KB. It stands inside of every page, so make it smaller than ${String(LARGEST / 1000)} KB`,
        );
    }
};

const checkSvg = (svg: string): string => {
    // Inside of the page its styles are not allowed, and beside it `currentColor` has no colour to take.
    if (svg.includes("currentColor") && STYLE.test(svg)) {
        throw new Error('The logo has both currentColor and styles. Write the other colours as fill="…" and stroke="…"');
    }

    return svg;
};

/** `folder` is where the configuration lies. */
export const readBrand = async (brand: Brand = {}, folder = "."): Promise<BrandFiles> => {
    const read = async (path: string): Promise<Buffer> => {
        try {
            return await readFile(resolve(folder, path));
        } catch {
            throw new Error(`The brand names "${path}", and there is no such file`);
        }
    };
    const picture = async (path: string): Promise<{ content: Buffer; type: string }> => {
        const type = PICTURES[extname(path).toLowerCase()];

        if (type === undefined) {
            throw new Error(`"${path}" is no picture a browser shows. Use ${Object.keys(PICTURES).join(", ")}`);
        }

        return { content: await read(path), type };
    };
    /** For what stands inside of the page. */
    const inline = async (path: string): Promise<string> => {
        const { content, type } = await picture(path);

        checkSize(path, content);

        return `data:${type};base64,${content.toString("base64")}`;
    };

    const svgOf = async (path: string): Promise<string> => {
        const content = await read(path);

        checkSize(path, content);

        return checkSvg(content.toString("utf8"));
    };
    const files: BrandFiles["files"] = {};
    const { credit = true, font, icon, image, logo, logoHasName, look } = brand;
    let fontFile: string | undefined;

    if (font) {
        const content = await read(font);

        if (content.subarray(0, 4).toString("latin1") !== "wOF2") {
            throw new Error(`"${font}" is not a WOFF2 font`);
        }

        files["assets/brand.woff2"] = content;
        fontFile = `brand.woff2?v=${shortHash(content)}`;
    }

    const style = styleOf(brand, fontFile);

    if (style) {
        files["assets/brand.css"] = style;
    }

    let shareImage: string | undefined;

    if (image) {
        const { content, type } = await picture(image);

        if (type === "image/svg+xml") {
            throw new Error(`"${image}" is shown where the page is shared, and nobody shows an SVG there. Use a PNG or a JPEG of 1200 by 630`);
        }

        shareImage = `share${extname(image).toLowerCase()}`;
        files[shareImage] = content;
    }

    const isSvg = logo !== undefined && extname(logo).toLowerCase() === ".svg";

    return {
        data: {
            hasCredit: credit,
            icon: icon && (await inline(icon)),
            image: shareImage,
            logo: logo && (await (isSvg ? svgOf(logo) : inline(logo))),
            logoHasName,
            look,
            // Its version, so that a browser takes the new one at once.
            style: style ? shortHash(style) : undefined,
        },
        files,
    };
};
