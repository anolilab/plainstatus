import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import type { Answers } from "./init.ts";
import { init } from "./init.ts";
import { createTools } from "./terminal.ts";
import { mergeWorkflow, missingExports, missingSettings, update } from "./update.ts";

const TEMPLATE = join(import.meta.dirname, "../template");
const PAGE = ".github/workflows/page.yml";
const WATCH = ".github/workflows/watch.yml";
const ANSWERS: Answers = {
    author: "octocat",
    language: "en",
    name: "Example",
    repository: "octocat/example-status",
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
const write = async (file: string, content: string): Promise<void> => {
    await writeFile(join(place.folder, file), content);
};
const git = async (...options: string[]) =>
    await createTools(place.folder).run("git", ["-c", "user.name=Octo", "-c", "user.email=octo@example.com", "-c", "commit.gpgsign=false", ...options]);
const save = async (): Promise<void> => {
    await git("add", "--all");
    await git("commit", "--quiet", "--no-verify", "--message", "Mine");
};

/** A page that `init` made with version 1.2.3, saved in Git. */
const begin = async (answers: Partial<Answers> = {}): Promise<void> => {
    await init(TEMPLATE, place.folder, "^1.2.3", { ...ANSWERS, ...answers });
    await git("init", "--quiet");
    await save();
};

/** The command, with a real Git and an npm that only says what it was asked. */
const run = async (version: string, { code = 0, given, reply }: { code?: number; given?: string; reply?: string } = {}) => {
    const asked: string[] = [];
    const installed: string[] = [];
    const said: string[] = [];
    const real = createTools(place.folder);

    await update(
        TEMPLATE,
        place.folder,
        version,
        { given, isAsking: reply !== undefined },
        {
            ...real,
            ask: async (question) => {
                asked.push(question);

                return reply ?? "";
            },
            run: async (command, options, more) => {
                if (command !== "npm") {
                    return await real.run(command, options, more);
                }

                installed.push(options.join(" "));

                return { code, output: "" };
            },
            say: (line) => {
                said.push(line);
            },
        },
    );

    return { asked, installed, said: said.join("\n") };
};

describe("update", () => {
    it("has nothing to do right after init", async () => {
        await begin();

        expect(await run("1.2.3")).toEqual({ asked: [], installed: [], said: "All is up to date, at 1.2.3." });
        expect((await git("status", "--porcelain")).output).toBe("");
    });

    it("raises the package and writes the files that got old, and leaves the owner's alone", async () => {
        await begin();

        const [page, config] = [await read(PAGE), await read("status.config.ts")];

        await write(PAGE, "name: Old\n");
        await write("status.config.ts", `${config}// mine\n`);
        await save();

        const { installed, said } = await run("2.0.0");

        expect(installed).toEqual(["install @anolilab/plainstatus@^2.0.0"]);
        expect(said).toContain("The package is at 2.0.0 now.");
        expect(said).toContain(`Wrote ${PAGE}`);
        expect(await read(PAGE)).toBe(page);
        expect((await git("diff", "--name-only")).output).toBe(PAGE);
    });

    it("does not bring back what the owner took away, but brings what is new", async () => {
        await begin();
        await git("rm", "--quiet", WATCH);
        await save();

        expect((await run("1.2.3")).said).toBe("All is up to date, at 1.2.3.");
        await expect(read(WATCH)).rejects.toThrow("ENOENT");

        // As in a repository from before the file was part of the template.
        await rm(join(place.folder, ".git"), { recursive: true });
        await git("init", "--quiet");
        await save();

        expect((await run("1.2.3")).said).toContain(`Wrote ${WATCH}`);
        expect(parse(await read(WATCH))).toHaveProperty("jobs.watch");
    });

    it("tells what only the owner may write", async () => {
        await begin();
        await write("worker.ts", "export default createChecker([page]);\n");
        await write("wrangler.jsonc", '{ "name": "mine", "triggers": { "crons": ["* * * * *"] }, "d1_databases": [{ "binding": "DB" }] }');
        await save();

        const { said } = await run("1.2.3");

        expect(said).toContain('By hand: worker.ts needs this line: export { Elsewhere } from "@anolilab/plainstatus/worker";');
        expect(said).toContain('By hand: wrangler.jsonc needs durable_objects.bindings: {"name":"ELSEWHERE","class_name":"Elsewhere"}');
        expect((await git("status", "--porcelain")).output).toBe("");
        await write("wrangler.jsonc", "{ broken");
        expect((await run("1.2.3")).said).toContain("wrangler.jsonc cannot be read");
    });

    it.each([
        ["asks a page that nobody watches yet", { reply: "r" }, "renovate.json"],
        ["takes the answer from the command line", { given: "dependabot" }, ".github/dependabot.yml"],
    ])("%s who tells about new versions", async (_name, options, file) => {
        await begin({ updates: "none" });

        expect((await run("1.2.3")).said).toContain("All is up to date");
        expect((await run("1.2.3", options)).said).toContain(`Wrote ${file}`);
        expect(await read(file)).toBe(await readFile(join(TEMPLATE, file), "utf8"));
        expect((await run("1.2.3", options)).asked).toEqual([]);
    });

    it("changes nothing before all is saved in Git", async () => {
        await init(TEMPLATE, place.folder, "^1.2.3", ANSWERS);
        await expect(run("2.0.0")).rejects.toThrow("not in Git yet");
        await git("init", "--quiet");
        await save();
        await write(PAGE, "name: Mine\n");
        await expect(run("2.0.0")).rejects.toThrow(PAGE);
        expect(await read(PAGE)).toBe("name: Mine\n");
    });

    it("changes nothing when npm fails, when the folder is newer, and when it is another folder", async () => {
        await begin();
        await write(PAGE, "name: Old\n");
        await save();
        await expect(run("2.0.0", { code: 1 })).rejects.toThrow("npm could not install");
        await expect(run("1.2.0")).rejects.toThrow("npx @anolilab/plainstatus@latest update");
        expect(await read(PAGE)).toBe("name: Old\n");
        await write("package.json", "{}");
        await save();
        await expect(run("2.0.0")).rejects.toThrow("no folder of a status page");
    });
});

describe("a workflow", () => {
    const [old, middle, young] = ["a", "b", "c"].map((letter) => letter.repeat(40));
    const workflow = (hash = "", version = "", node = ""): string => `- uses: "actions/checkout@${hash}" # v${version}\n  node-version: "${node}"\n`;

    it("keeps the versions that are newer, theirs or ours", () => {
        const ours = workflow(middle, "7.0.9", "26.9.0");

        expect(mergeWorkflow(ours, workflow(young, "7.0.10", "26.15.1"))).toBe(workflow(young, "7.0.10", "26.15.1"));
        expect(mergeWorkflow(ours, workflow(old, "6.10.0", "24.1.0"))).toBe(ours);
        expect(mergeWorkflow(ours, "name: Another\n")).toBe(ours);
        expect(mergeWorkflow(ours, ours.replaceAll("\n", "\r\n"))).toBe(ours.replaceAll("\n", "\r\n"));
    });
});

describe("the settings of the Worker", () => {
    it("may say more, in another order, and with comments", async () => {
        const ours = await readFile(join(TEMPLATE, "wrangler.jsonc"), "utf8");
        const theirs = `{
            // "exports": none, see https://example.com
            "vars": { "URL": "https://example.com/,}" }, /* mine */
            "exports": { "Elsewhere": { "storage": "sqlite", "type": "durable-object" } },
            "durable_objects": { "bindings": [{ "name": "OTHER", "class_name": "Other" }, { "class_name": "Elsewhere", "name": "ELSEWHERE" },], },
            "d1_databases": [{ "binding": "DB", "database_id": "1", "database_name": "example" }],
            "triggers": { "crons": ["* * * * *"] },
            "compatibility_flags": ["global_fetch_strictly_public", "nodejs_compat"], // both
        }`;

        expect(missingSettings(ours, theirs)).toEqual([]);
        expect(missingSettings(ours, theirs.replace('"* * * * *"', '"*/5 * * * *"'))).toEqual(['triggers.crons: "* * * * *"']);
    });

    it("hands over every class, in whatever way", async () => {
        const ours = await readFile(join(TEMPLATE, "worker.ts"), "utf8");

        expect(missingExports(ours, ours)).toEqual([]);
        expect(missingExports(ours, 'export {\n    Elsewhere,\n} from "@anolilab/plainstatus/worker";')).toEqual([]);
        expect(missingExports(ours, "")).toHaveLength(1);
    });
});
