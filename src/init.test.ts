import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Answers } from "./init.ts";
import { idFrom, init } from "./init.ts";

const TEMPLATE = join(import.meta.dirname, "../template");
const PLACE_LEFT = /\{\{\w+\}\}/u;
const ANSWERS: Answers = {
    author: "octocat",
    language: "en",
    name: 'Müller & "Co"',
    repository: "example/status",
    site: "https://example.com",
    timeZone: "Europe/Berlin",
    url: "https://status.example.com",
};
const place = { folder: "" };

beforeEach(async () => {
    place.folder = await mkdtemp(join(tmpdir(), "plainstatus-"));
});

afterEach(async () => {
    await rm(place.folder, { recursive: true });
});

const read = async (file: string): Promise<string> => await readFile(join(place.folder, file), "utf8");

describe("init", () => {
    it("writes every file, with no place left empty", async () => {
        const files = await init(TEMPLATE, place.folder, "^1.2.3", ANSWERS);

        expect(files).toEqual(
            expect.arrayContaining([
                ".github/workflows/page.yml",
                ".github/workflows/watch.yml",
                ".gitignore",
                "status.config.ts",
                "worker.ts",
                "wrangler.jsonc",
            ]),
        );

        for (const file of files) {
            expect(await read(file), file).not.toMatch(PLACE_LEFT);
        }

        expect(JSON.parse(await read("package.json"))).toMatchObject({ dependencies: { "@anolilab/plainstatus": "^1.2.3" }, name: "muller-co-status" });
        expect(await read("status.config.ts")).toContain(String.raw`name: "Müller & \"Co\""`);
        // GitHub's own places stay.
        expect(await read(".github/workflows/page.yml")).toContain("{{ github.token }}");
        expect(await read("README.md")).toContain("https://github.com/organizations/example/settings/apps/new?");
    });

    it("changes nothing when a file is there already", async () => {
        await writeFile(join(place.folder, "worker.ts"), "mine");

        await expect(init(TEMPLATE, place.folder, "^1.2.3", ANSWERS)).rejects.toThrow("there already: worker.ts");
        expect(await read("worker.ts")).toBe("mine");
        await expect(read("package.json")).rejects.toThrow("ENOENT");
    });

    it("refuses a wrong answer before it writes", async () => {
        await expect(init(TEMPLATE, place.folder, "^1.2.3", { ...ANSWERS, repository: "status" })).rejects.toThrow("not written as owner/name");
        await expect(read("package.json")).rejects.toThrow("ENOENT");
    });

    it.each([
        ["Example", "example"],
        ["Müller & Co", "muller-co"],
        ["3D Print", "d-print"],
        ["東京", "status"],
    ])("makes an id from %s", (name, id) => {
        expect(idFrom(name)).toBe(id);
    });
});
