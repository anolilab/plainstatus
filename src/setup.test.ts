import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Brand } from "./config.ts";
import { http, resolvePage } from "./config.ts";
import { setup } from "./setup.ts";
import type { RunOptions, Tools } from "./terminal.ts";
import { createTools } from "./terminal.ts";

const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs1" }).toString();
const CONFIG = 'export default definePage({\n    checker: "https://example-status.your-subdomain.workers.dev",\n});\n';
const posts = { authors: ["octocat"] as [string], repository: "octocat/example-status" };
const page = {
    ...resolvePage({
        id: "example",
        name: "Example",
        parts: [{ check: http("https://example.com"), id: "site", name: "Website" }],
        posts,
        url: "https://octocat.github.io/example-status/",
    }),
    posts,
};

const CONFIG_FILE = "status.config.ts";
const STATE = /state=(\w+)/u;

type Answers = Record<string, { code?: number; output?: string }>;

const CREATE = "gh repo create octocat/example-status --public --source . --remote origin --push";
const MESSAGE = "Set up the status page [skip ci]";
const WRITTEN = [".gitignore", ".github/workflows/page.yml", "package.json", CONFIG_FILE, "worker.ts"];
const place = { folder: "", remote: "", root: "" };

beforeEach(async () => {
    place.root = await mkdtemp(join(tmpdir(), "plainstatus-"));
    place.folder = join(place.root, "example-status");
    place.remote = join(place.root, "github/octocat/example-status.git");
    await mkdir(join(place.folder, ".github/workflows"), { recursive: true });
    await Promise.all(WRITTEN.map(async (file) => await writeFile(join(place.folder, file), file === CONFIG_FILE ? CONFIG : "written by init\n")));
    // A person's Git, for which github.com is a folder here.
    await writeFile(
        join(place.root, "gitconfig"),
        `[user]\nname = Octo\nemail = octo@example.com\n[url "file://${place.root}/github/"]\ninsteadOf = https://github.com/\ninsteadOf = git@github.com:\n`,
    );
});

afterEach(async () => {
    await rm(place.root, { recursive: true });
});

const git = async (options: string[], folder = place.folder) =>
    await createTools(folder).run("git", options, { env: { GIT_CONFIG_GLOBAL: join(place.root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" } });
const namesOn = async (folder: string): Promise<string[]> => {
    const { output } = await git(["ls-tree", "-r", "--name-only", "main"], folder);

    return output.split("\n");
};
const createRemote = async (): Promise<void> => {
    await git(["init", "--quiet", "--bare", "--initial-branch", "main", place.remote]);
};

/** A computer with a real Git, on which nothing was done yet. `answers` say what another command says instead of nothing. */
const computer = (answers: Answers = {}, replies: Record<string, string> = {}, over: Partial<Tools> = {}, own: typeof page & { brand?: Brand } = page) => {
    const asked: string[] = [];
    const ran: string[] = [];
    const said: string[] = [];
    const inputs: string[] = [];
    const known: Answers = {
        "gh api repos/octocat/example-status/pages": { code: 1 },
        "gh api users/octocat": { output: "User" },
        "gh repo view": { code: 1 },
        "wrangler secret list": { output: "[]" },
        ...answers,
    };
    const tools: Tools = {
        again: "npm run setup",
        ask: async (question, fallback = "") => {
            asked.push(question);

            return Object.entries(replies).find(([words]) => question.includes(words))?.[1] ?? fallback;
        },
        fetch: async (url) =>
            url.includes("/app-manifests/a-code/conversions")
                ? Response.json({ id: 42, pem: PEM, slug: "example-status" })
                : Response.json({ id: 7 }, { status: url.endsWith("/installation") ? 200 : 500 }),
        // What the browser does: it takes the form to GitHub, where the person presses the button.
        open: async (address) => {
            const form = await (await fetch(address)).text();
            const state = STATE.exec(form)?.[1] ?? "";

            await fetch(`${address}done?code=a-code&state=${state}`, { redirect: "manual" });
        },
        run: async (command, options, { env, input }: RunOptions = {}) => {
            const line = [command, ...options].join(" ");
            const [, answer] = Object.entries(known).find(([start]) => line.startsWith(start)) ?? [];

            if (command === "git" && !answer) {
                return await git(options);
            }

            ran.push(line);

            if (input !== undefined) {
                inputs.push(input);
            }

            if (line === "npm install") {
                await mkdir(join(place.folder, "node_modules/wrangler"), { recursive: true });
                await writeFile(join(place.folder, "package-lock.json"), "{}");
            }

            if (line === CREATE) {
                await createRemote();
                await git(["remote", "add", "origin", "https://github.com/octocat/example-status.git"]);
                await git(["push", "--quiet", "--set-upstream", "origin", "HEAD"]);
            }

            if (env?.["WRANGLER_OUTPUT_FILE_PATH"] !== undefined) {
                await writeFile(
                    env["WRANGLER_OUTPUT_FILE_PATH"],
                    '{"type":"wrangler-session","version":1}\n{"type":"deploy","targets":["schedule: * * * * *","example-status.octo.workers.dev"]}\n',
                );
            }

            return { code: 0, output: "", ...answer };
        },
        say: (line) => {
            said.push(line);
        },
        wait: async () => undefined,
        ...over,
    };

    return { asked, inputs, ran, said, start: async () => await setup(place.folder, WRITTEN, async () => own, tools) };
};

/** What GitHub and Cloudflare say after a first run. */
const DONE: Answers = {
    "gh api repos/octocat/example-status/pages": { output: '{"build_type":"workflow","cname":null}' },
    "gh repo view": {},
    "wrangler secret list": { output: '[{"name":"GITHUB_APP_ID"},{"name":"GITHUB_PRIVATE_KEY"}]' },
};

describe("setup", { timeout: 20_000 }, () => {
    it("goes from a folder to a page that is online", async () => {
        const { asked, inputs, ran, said, start } = computer();

        await start();

        expect(ran).toEqual([
            "npm install",
            "wrangler deploy",
            "gh auth status",
            "gh repo view octocat/example-status --json name",
            CREATE,
            "gh api repos/octocat/example-status/pages",
            "gh api --silent --method POST repos/octocat/example-status/pages --raw-field build_type=workflow",
            "gh workflow run page.yml --repo octocat/example-status",
            "wrangler secret list --format json",
            "gh api users/octocat --jq .type",
            "wrangler secret bulk",
        ]);
        expect(asked).toHaveLength(2);
        expect(await namesOn(place.remote)).toEqual([...WRITTEN, "package-lock.json"].toSorted((a, b) => a.localeCompare(b, "en")));
        expect((await git(["show", `main:${CONFIG_FILE}`], place.remote)).output).toContain('checker: "https://example-status.octo.workers.dev"');
        // The page is started once there is a place for it, and not by the push.
        expect((await git(["log", "--format=%s", "main"], place.remote)).output).toBe(MESSAGE);
        expect(inputs.map((input) => JSON.parse(input) as unknown)).toEqual([{ GITHUB_APP_ID: "42", GITHUB_PRIVATE_KEY: PEM }]);
        expect(said.join("\n")).toContain("your page is at https://octocat.github.io/example-status/");
        // The key goes to Cloudflare and nowhere else.
        expect([...ran, ...said].join("\n")).not.toContain("PRIVATE KEY");
    });

    it("asks nothing and changes nothing when it is done", async () => {
        await computer().start();

        const before = (await git(["rev-parse", "main"], place.remote)).output;
        const { asked, inputs, ran, start } = computer(DONE);

        await start();

        expect(ran.filter((line) => line.startsWith("gh repo create") || line.includes("--method"))).toEqual([]);
        expect((await git(["rev-parse", "main"], place.remote)).output).toBe(before);
        expect([asked, inputs]).toEqual([[], []]);
    });

    it("publishes the brand's files, or the page could not be built there", async () => {
        await mkdir(join(place.folder, "brand"));
        await Promise.all(["logo.svg", "draft.svg"].map(async (name) => await writeFile(join(place.folder, "brand", name), "<svg/>")));
        await computer({}, {}, {}, { ...page, brand: { logo: "brand/logo.svg" } }).start();

        const published = await namesOn(place.remote);

        expect(published).toContain("brand/logo.svg");
        expect(published).not.toContain("brand/draft.svg");
    });

    it("does nothing at all when a file of the brand is not there", async () => {
        const { ran, start } = computer({}, {}, {}, { ...page, brand: { logo: "brand/none.svg" } });

        await expect(start()).rejects.toThrow('The brand names "brand/none.svg", and there is no such file');
        expect(ran.filter((line) => !line.startsWith("npm"))).toEqual([]);
    });

    it("publishes a file with any name into a repository that has a commit, and says when one is kept out", async () => {
        await git(["init", "--quiet", "--initial-branch", "main"]);
        await git(["commit", "--quiet", "--allow-empty", "--message", "Mine"]);
        await mkdir(join(place.folder, "brand"));
        await Promise.all(["lögo.svg", "icon.svg"].map(async (name) => await writeFile(join(place.folder, "brand", name), "<svg/>")));

        const own = { ...page, brand: { icon: "./brand/icon.svg", logo: "brand/lögo.svg" } };

        await writeFile(join(place.folder, ".gitignore"), "icon.svg\n");
        await expect(computer({}, {}, {}, own).start()).rejects.toThrow("The page needs brand/icon.svg, and .gitignore keeps it out of the repository");

        await writeFile(join(place.folder, ".gitignore"), "");
        await computer({}, {}, {}, own).start();
        expect((await git(["-c", "core.quotePath=false", "ls-files", "brand"])).output).toBe("brand/icon.svg\nbrand/lögo.svg");
    });

    it("publishes no file it does not know", async () => {
        await writeFile(join(place.folder, ".env"), "s3cret");
        await writeFile(join(place.folder, "app.private-key.pem"), PEM);
        await computer().start();

        const published = await namesOn(place.remote);

        expect(published).toContain("worker.ts");
        expect(published).not.toContain(".env");
        expect(published).not.toContain("app.private-key.pem");
        // Nor does it wait for the owner's next commit.
        expect((await git(["diff", "--cached", "--name-only"])).output).toBe("");
    });

    it("saves its files into a repository that has a commit, and leaves the owner's changes alone", async () => {
        await git(["init", "--quiet", "--initial-branch", "main"]);
        await writeFile(join(place.folder, "LICENSE"), "mine");
        await git(["add", "LICENSE"]);
        await git(["commit", "--quiet", "--message", "Mine"]);
        await writeFile(join(place.folder, "LICENSE"), "not finished");
        await git(["add", "LICENSE"]);
        await computer().start();

        expect(await namesOn(place.remote)).toEqual(expect.arrayContaining(["LICENSE", "package-lock.json", ...WRITTEN]));
        expect((await git(["show", "main:LICENSE"], place.remote)).output).toBe("mine");
        expect((await git(["status", "--porcelain"])).output).toContain("LICENSE");
    });

    it("goes on after a commit that did not work", async () => {
        const refused = computer({ "git commit": { code: 1 } });

        await expect(refused.start()).rejects.toThrow('"git commit --quiet" did not work');
        await computer().start();

        expect(await namesOn(place.remote)).toEqual(expect.arrayContaining(WRITTEN));
    });

    it("puts nothing on GitHub that nobody agreed to", async () => {
        const { ran, start } = computer({}, { "Create the public repository": "no" });

        await start();

        expect(ran.at(-1)).toBe("gh repo view octocat/example-status --json name");
    });

    it("asks before it pushes what somebody else wrote", async () => {
        await computer().start();
        await writeFile(join(place.folder, "worker.ts"), "a draft");
        await git(["commit", "--quiet", "--all", "--message", "Unfinished"]);

        const refused = computer(DONE, { "Push the commits": "no" });
        const agreed = computer(DONE);

        await refused.start();
        expect((await git(["show", "main:worker.ts"], place.remote)).output).not.toBe("a draft");

        await agreed.start();
        expect(agreed.asked).toHaveLength(1);
        expect((await git(["show", "main:worker.ts"], place.remote)).output).toBe("a draft");
    });

    it("pushes into a repository that was made by hand, in the way the person signs in", async () => {
        await createRemote();

        const { asked, start } = computer({ ...DONE, "gh config get git_protocol": { output: "ssh" } });

        await start();

        expect(asked).toHaveLength(1);
        expect(await namesOn(place.remote)).toContain("worker.ts");
        expect((await git(["config", "remote.origin.url"])).output).toBe("git@github.com:octocat/example-status.git");
    });

    it("stops at another branch, and at the folder of another repository", async () => {
        await git(["init", "--quiet", "--initial-branch", "draft"]);
        await expect(computer().start()).rejects.toThrow('this folder is on "draft"');

        await git(["checkout", "--quiet", "-b", "main"]);
        await git(["remote", "add", "origin", "https://token@github.com/octocat/other.git"]);
        await expect(computer(DONE).start()).rejects.toThrow("belongs to another repository than octocat/example-status");
        await expect(computer(DONE).start()).rejects.not.toThrow("token");
    });

    it("stops at what does not work, and says how to go on", async () => {
        const { ran, start } = computer({ "wrangler deploy": { code: 1 } });

        await expect(start()).rejects.toThrow('"wrangler deploy" did not work. Repair what it says, then: npm run setup');
        expect(ran.at(-1)).toBe("wrangler deploy");
    });

    it("deploys the checker also without GitHub's command line, and says what it needs", async () => {
        const { ran, said, start } = computer({ "gh auth status": { code: 127 } });

        await start();

        expect(ran.at(-1)).toBe("gh auth status");
        expect(said.at(-1)).toContain("https://cli.github.com");
    });

    it("waits for the installation, also when GitHub is busy for a moment", async () => {
        const statuses = [502, 404, 200];
        const { said, start } = computer(
            {},
            {},
            {
                fetch: async (url) =>
                    url.includes("/conversions")
                        ? Response.json({ id: 42, pem: PEM, slug: "example-status" })
                        : Response.json({ id: 7 }, { status: statuses.shift() ?? 500 }),
            },
        );

        await start();

        expect(said).toContain("The App is installed. Posts open and close by themselves.");
        expect(statuses).toEqual([]);
    });

    it("does not call an App installed that it cannot ask about", async () => {
        await createRemote();

        const { said, start } = computer(DONE);

        await start();

        expect(said.join("\n")).toContain("https://github.com/octocat/example-status/settings/installations");
        expect(said).not.toContain("The App is installed. Posts open and close by themselves.");
    });

    it("still says where the page is when the App could not be made", async () => {
        const { said, start } = computer({ "wrangler secret bulk": { code: 1 } });

        await start();

        expect(said.at(-2)).toContain("First delete the App, as its key is lost");
        expect(said.at(-2)).toContain("To try this step again: npm run setup");
        expect(said.at(-1)).toContain("your page is at https://octocat.github.io/example-status/");
    });

    it("tells GitHub and the owner about an address of one's own", async () => {
        await createRemote();

        const { ran, said, start } = computer(DONE);
        const { url } = page;

        page.url = "https://status.example.com/";
        await start();
        page.url = url;

        expect(ran).toContain("gh api --silent --method PUT repos/octocat/example-status/pages --raw-field cname=status.example.com");
        expect(said.at(-1)).toContain("a CNAME from status.example.com to octocat.github.io");
    });
});

describe("the terminal", () => {
    it("hands over what a command reads, and returns what it says and how it ended", async () => {
        const { run } = createTools(place.folder);
        const echo = "process.stdin.pipe(process.stdout); process.stdin.on('end', () => { process.exitCode = 3 })";

        expect(await run(process.execPath, ["-e", echo], { input: "s3cret" })).toEqual({ code: 3, output: "s3cret" });
        expect(await run("no-such-command-here", [])).toEqual({ code: 127, output: "" });
    });

    it("says how to run the setup from where the person is", () => {
        expect(createTools(".").again).toBe("npm run setup");
        expect(createTools("my-status").again).toBe("cd my-status && npm run setup");
    });

    it("finds wrangler from a folder that is given as people type it", async () => {
        const wrangler = join(place.folder, "node_modules/wrangler/bin");

        await mkdir(wrangler, { recursive: true });
        await writeFile(join(wrangler, "wrangler.js"), "console.log(process.argv[2])");

        expect(await createTools(relative(process.cwd(), place.folder)).run("wrangler", ["deploy"])).toEqual({ code: 0, output: "deploy" });
    });
});
