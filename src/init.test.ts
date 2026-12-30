import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { http, resolvePage } from "./config.ts";
import type { Answers } from "./init.ts";
import { answersFrom, findAddress, idFrom, init } from "./init.ts";
import { postsFrom } from "./issues.ts";

const TEMPLATE = join(import.meta.dirname, "../template");
const PLACE_LEFT = /\{\{\w+\}\}/u;
const ANSWERS: Answers = {
    author: "octocat",
    language: "en",
    name: 'Müller & "Co"',
    repository: "example/status",
    site: "https://example.com",
    timeZone: "Europe/Berlin",
    updates: "dependabot",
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

    it("writes issue forms that GitHub can read and the page understands", async () => {
        await init(TEMPLATE, place.folder, "^1.2.3", ANSWERS);

        interface Field {
            default?: number;
            label: string;
            options?: string[];
        }

        const fill = async (form: string, words: Record<string, string>): Promise<string> => {
            const { body } = parse(await read(`.github/ISSUE_TEMPLATE/${form}.yml`)) as { body: { attributes: Field }[] };

            // As GitHub writes a filled form into the issue.
            return body
                .map(({ attributes: { default: chosen, label, options } }) => {
                    // The number of a choice, as a person clicks it.
                    const choice = options?.[Number(words[label] ?? chosen)];

                    return `### ${label}\n\n${choice ?? words[label] ?? "_No response_"}`;
                })
                .join("\n\n");
        };
        const page = resolvePage({
            id: "example",
            name: "Example",
            parts: [{ check: http("https://example.com"), id: "site", name: "Website" }],
            posts: { authors: ["octocat"], repository: "example/status" },
            url: "https://status.example.com",
        });
        const issue = { closed_at: null, created_at: "2026-12-30T10:00:00Z", state: "open", title: "Move", user: { login: "octocat", type: "User" } } as const;
        const { mistakes, posts } = postsFrom(
            page,
            [
                {
                    ...issue,
                    body: await fill("planned", { Ends: "2027-01-03 07:00", Parts: "Website", Starts: "2027-01-03 06:00", "What happens": "We move." }),
                    number: 1,
                },
                { ...issue, body: await fill("problem", { "What happens": "It is slow." }), number: 2 },
                { ...issue, body: await fill("problem", { "How bad": "0", "What happens": "Look into the spam folder." }), number: 3 },
                { ...issue, body: await fill("problem", { "How bad": "2", "What happens": "Nothing works." }), number: 4 },
            ],
            [],
        );

        expect(mistakes).toEqual([]);
        expect(posts[1]).not.toHaveProperty("weight");
        expect(posts).toMatchObject([
            { endsAt: "2027-01-03T07:00:00.000Z", kind: "planned", parts: ["site"], updates: [{ text: "We move." }] },
            { kind: "problem", parts: [], updates: [{ text: "It is slow." }] },
            { updates: [{ text: "Look into the spam folder." }], weight: "note" },
            { updates: [{ text: "Nothing works." }], weight: "outage" },
        ]);
    });

    it.each([
        ["one that answers", { status: 200 }, "https://example.com", undefined],
        ["the end of a redirect", { redirected: true, status: 200, url: "https://www.example.com/en" }, "https://www.example.com/en", undefined],
        ["one that answers something else", { status: 403 }, "https://example.com", "https://example.com answers 403, and only 200 counts as working"],
        ["one that does not answer", undefined, "https://example.com", "https://example.com does not answer right now"],
    ])("checks %s", async (_name, answer, address, warning) => {
        const send = async (): Promise<Response> => {
            if (!answer) {
                throw new TypeError("fetch failed");
            }

            return { body: null, redirected: false, url: "https://example.com/", ...answer } as Response;
        };

        expect(await findAddress("https://example.com", send)).toEqual({ address, ...(warning && { warning }) });
    });

    it.each([
        ["dependabot", [".github/dependabot.yml"]],
        ["renovate", ["renovate.json"]],
        ["none", []],
    ] as const)("writes what %s needs, and nothing of the others", async (updates, expected) => {
        const files = await init(TEMPLATE, place.folder, "^1.2.3", { ...ANSWERS, updates });

        expect(files.filter((file) => file.includes("dependabot") || file.includes("renovate"))).toEqual(expected);
    });

    it("keeps Renovate from opening an issue of its own, as the issues are the posts", async () => {
        await init(TEMPLATE, place.folder, "^1.2.3", { ...ANSWERS, updates: "renovate" });

        expect(JSON.parse(await read("renovate.json"))).toHaveProperty("extends", expect.arrayContaining([":disableDependencyDashboard"]));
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

describe("the questions", () => {
    const talk = (typed: Record<string, string>) => {
        const asked: string[] = [];

        return {
            ask: async (question: string, fallback?: string) => {
                asked.push(question);

                return typed[question] ?? fallback ?? "";
            },
            asked,
        };
    };
    const NAME = "What is your product called?";
    const SITE = "Its address?";

    it("are two, and three times Enter, for someone who is signed in to GitHub", async () => {
        const { ask, asked } = talk({ [NAME]: "Müller & Co", [SITE]: "mueller.example" });

        expect(await answersFrom({ "time-zone": "Europe/Berlin" }, "Octocat", ask)).toEqual({
            author: "Octocat",
            language: "en",
            name: "Müller & Co",
            repository: "Octocat/muller-co-status",
            site: "https://mueller.example",
            timeZone: "Europe/Berlin",
            updates: "dependabot",
            url: "https://octocat.github.io/muller-co-status/",
        });
        expect(asked).toHaveLength(5);
    });

    it("are not asked for what the command line says", async () => {
        const { ask, asked } = talk({});
        const given = { author: "me", name: "Example", repository: "example/status", site: "https://example.com", updates: "none", url: "status.example.com" };

        expect(await answersFrom(given, undefined, ask)).toMatchObject({ author: "me", site: "https://example.com", url: "https://status.example.com" });
        expect(asked).toEqual([]);
    });

    it("ask again when nobody can say what the answer means", async () => {
        const answers = ["what?", "R"];

        expect(
            await answersFrom(
                { author: "me", name: "Example", repository: "example/status", site: "example.com", url: "x.example" },
                undefined,
                async () => answers.shift() ?? "",
            ),
        ).toMatchObject({ updates: "renovate" });
        expect(answers).toEqual([]);
        await expect(answersFrom({ name: "Example", site: "example.com", updates: "robot" }, "octocat")).rejects.toThrow('not "robot"');
    });

    it("are named when nobody can answer", async () => {
        await expect(answersFrom({ name: "Example" }, undefined)).rejects.toThrow("Say these too: --site, --repository, --url, --author");
        expect(await answersFrom({ name: "Example", site: "example.com" }, "octocat")).toMatchObject({
            repository: "octocat/example-status",
            updates: "dependabot",
        });
    });
});
