import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readBrand } from "./brand.ts";
import { contrastOf, paletteOf } from "./colors.ts";
import type { Brand, PageConfig } from "./config.ts";
import { definePage, http, resolvePage } from "./config.ts";
import { preview } from "./preview.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="currentColor"/></svg>';
const PAIRS = /--color-([\w-]+):light-dark\((#\w+),(#\w+)\)/gu;
const TOO_WEAK = /^The brand's accent #ffcc00 on #f4f4f2 \(light\) cannot be read well: its contrast is 1\.4, and people need 4\.5\. #\w{6} would do$/u;
const OWN_FONT = /src:url\("brand\.woff2\?v=\w{8}"\) format\("woff2"\)/u;
const place = {} as { folder: string; server?: Server };
const page: PageConfig = {
    id: "example",
    name: "Example",
    parts: [
        { check: http("https://example.com"), id: "site", name: "Website" },
        { check: http("https://example.com"), id: "mail", name: "Mail" },
    ],
    url: "https://status.example.com",
};

beforeEach(async () => {
    place.folder = await mkdtemp(join(tmpdir(), "plainstatus-brand-"));
});

afterEach(async () => {
    place.server?.close();
    await rm(place.folder, { recursive: true });
});

const withFile = async (name: string, content: string | Uint8Array, brand: Brand) => {
    await writeFile(join(place.folder, name), content);

    return await readBrand(brand, place.folder);
};
const styleOf = async (brand: Brand): Promise<string> => {
    const { files } = await readBrand(brand);

    return String(files["assets/brand.css"] ?? "");
};

describe("a brand", () => {
    it("changes nothing when it says nothing", async () => {
        expect(await readBrand({}, place.folder)).toEqual({ data: { hasCredit: true }, files: {} });
    });

    it.each([
        ["white and blue", { accent: "#0044cc", background: "#fff", text: "#111" }],
        ["paper and green", { accent: "#0b5d5e", background: "#fbf6ec", text: "#1d2b2a" }],
        ["a dark light look", { accent: "#ffd166", background: "#1b2a49", text: "#ffffff" }],
        ["as little contrast as is allowed", { accent: "#767676", background: "#ffffff", text: "#767676" }],
    ])("can be read in every colour that is mixed from it: %s", async (_name, light) => {
        const pairs = Array.from((await styleOf({ light })).matchAll(PAIRS), ([, name = "", day = "", night = ""]) => {
            return { day, name, night };
        });
        const colorOf = (name: string, look: "day" | "night"): string => pairs.find((pair) => pair.name === name)?.[look] ?? "";

        expect(pairs).toHaveLength(Object.keys(paletteOf({ background: "#ffffff", text: "#000000" })).length);

        for (const look of ["day", "night"] as const) {
            for (const name of ["accent", "bad", "ink", "ok", "quiet", "warn"]) {
                expect(contrastOf(colorOf(name, look), colorOf("page", look)), `${name} at ${look}`).toBeGreaterThanOrEqual(4.5);
            }

            for (const name of ["ink", "quiet"]) {
                expect(contrastOf(colorOf(name, look), colorOf("step", look)), `${name} on a step at ${look}`).toBeGreaterThanOrEqual(4.5);
            }

            expect(contrastOf(colorOf("edge", look), colorOf("page", look))).toBeGreaterThanOrEqual(3);
        }
    });

    it("is refused when nobody could read it, and told what would do", async () => {
        await expect(readBrand({ light: { accent: "#ffcc00" } })).rejects.toThrow(TOO_WEAK);
        await expect(readBrand({ dark: { background: "#333333", text: "#777777" } })).rejects.toThrow("The brand's text #777777 on #333333 (dark)");
        expect(contrastOf("#ffffff", "#000000")).toBeCloseTo(21);
    });

    it("may have one look only", async () => {
        const { data, files } = await readBrand({ look: "light" });

        expect(data.look).toBe("light");
        expect(files["assets/brand.css"]).toContain("html{color-scheme:light}");
        // Its colours as well: those of the page itself follow the device.
        expect(files["assets/brand.css"]).toContain("--color-page:light-dark(#f4f4f2,#0e0f11)");
    });

    it("brings its own font, and nothing that only calls itself one", async () => {
        const { data, files } = await withFile("own.woff2", "wOF2 and more", { font: "own.woff2" });

        expect(files["assets/brand.css"]).toMatch(OWN_FONT);
        expect(String(files["assets/brand.woff2"])).toBe("wOF2 and more");
        expect(data.style).toHaveLength(8);
        await expect(withFile("own.ttf", "true type", { font: "own.ttf" })).rejects.toThrow('"own.ttf" is not a WOFF2 font');
    });

    it("has a logo of any kind", async () => {
        expect((await withFile("logo.svg", SVG, { logo: "logo.svg", logoHasName: true })).data).toMatchObject({ logo: SVG, logoHasName: true });
        expect((await withFile("logo.PNG", "png", { logo: "logo.PNG" })).data.logo).toBe("data:image/png;base64,cG5n");
        await expect(withFile("logo.gif", "gif", { logo: "logo.gif" })).rejects.toThrow("is no picture a browser shows");
        await expect(withFile("big.png", "x".repeat(70_000), { logo: "big.png" })).rejects.toThrow('"big.png" has 70 KB');
        await expect(withFile("big.svg", `<svg>${"x".repeat(70_000)}</svg>`, { logo: "big.svg" })).rejects.toThrow('"big.svg" has 70 KB');
        await expect(readBrand({ logo: "brand/none.svg" }, place.folder)).rejects.toThrow('The brand names "brand/none.svg", and there is no such file');
    });

    it("has a logo with styles or with the colour of the text, not both: the page would refuse the styles", async () => {
        await expect(withFile("a.svg", '<svg><path fill="currentColor" style="stroke:red"/></svg>', { logo: "a.svg" })).rejects.toThrow(
            "both currentColor and styles",
        );
        await expect(withFile("b.svg", "<svg><style>.a{fill:red}</style></svg>", { logo: "b.svg" })).resolves.toBeDefined();
    });

    it("has a picture for where the page is shared, which is no SVG", async () => {
        const { data, files } = await withFile("card.jpg", "jpeg", { image: "card.jpg" });

        expect(data.image).toBe("share.jpg");
        expect(String(files["share.jpg"])).toBe("jpeg");
        await expect(withFile("card.svg", SVG, { image: "card.svg" })).rejects.toThrow("Use a PNG or a JPEG");
    });

    it("is refused in the configuration when a colour or a file cannot work", () => {
        const withBrand = (brand: Brand) => () => definePage({ ...page, brand });

        expect(withBrand({ light: { text: "navy" } })).toThrow('color "navy" is not written as #rrggbb');
        expect(withBrand({ logo: "../logo.svg" })).toThrow('file "../logo.svg" must lie beside the configuration');

        for (const icon of ["/icon.svg", "./../icon.svg", "brand/../../icon.svg", String.raw`C:\\icon.svg`]) {
            expect(withBrand({ icon }), icon).toThrow("must lie beside");
        }

        expect(withBrand({ icon: "./brand/my..icon.svg" })).not.toThrow();
        expect(withBrand({ logoHasName: true })).toThrow("no logo");
        expect(withBrand({ dark: { accent: "#abc" }, logo: "brand/logo.svg" })).not.toThrow();
        expect(() => definePage({ ...page, links: [{ text: "Imprint", url: "imprint" }] })).toThrow('the link "Imprint" leads to "imprint"');
    });
});

describe("the preview", () => {
    const start = async (): Promise<string> => {
        const own = resolvePage({ ...page, brand: { light: { accent: "#0044cc" } }, language: "de" });
        const { address, server } = await preview({
            assets: join(import.meta.dirname, "../messages"),
            folder: place.folder,
            port: 0,
            readPage: async () => own,
            render: ({ data }) => `${data.name}: ${data.posts.map(({ title }) => title).join(",")}, ${data.answer}`,
        });

        place.server = server;

        return address;
    };

    it("shows a page that is not online, with a past problem in its language", async () => {
        const address = await start();
        const response = await fetch(address);

        expect(response.url).toBe(`${address}/works/`);
        expect(await response.text()).toBe(`Example: Problem mit: Website, ${address}/works/status.json`);
        const status = await fetch(`${address}/down/status.json`);

        expect(await status.json()).toMatchObject({ parts: [{ state: "down" }, { state: "works" }], state: "down" });
        const style = await fetch(`${address}/down/assets/brand.css`);

        expect(await style.text()).toContain("--color-accent:light-dark(#0044cc,");

        const answers = await Promise.all(["assets/en.json", "nothing.html"].map(async (path) => await fetch(`${address}/down/${path}`)));

        expect(answers.map((answer) => answer.status)).toEqual([200, 404]);
    });

    it("lives on after a request that is no address", async () => {
        const address = await start();
        const status = await new Promise((_resolve) => {
            get({ host: "127.0.0.1", path: "//", port: new URL(address).port }, (response) => {
                _resolve(response.statusCode);
            });
        });

        expect(status).toBe(302);
        expect((await fetch(address)).status).toBe(200);
    });

    it("shows files of the page only", async () => {
        const address = await start();
        // Beside the folder of the page's files lies the package's own.
        const answers = await Promise.all(["assets/%2e%2e%2fpackage.json", "package.json"].map(async (path) => await fetch(`${address}/down/${path}`)));

        expect(answers.map(({ status }) => status)).toEqual([404, 404]);
    });
});
