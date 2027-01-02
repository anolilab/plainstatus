/**
 * The page in each of its states, on this computer: `pnpm demo`, then http://localhost:4321/. Everything in it is invented.
 * `pnpm demo --write <folder>` writes the pages and stops.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { BrandFiles } from "../src/brand.ts";
import { readBrand } from "../src/brand.ts";
import type { Render } from "../src/build.ts";
import { buildSite, writeSite } from "../src/build.ts";
import type { Brand, ResolvedPage } from "../src/config.ts";
import { http, resolvePage } from "../src/config.ts";
import type { CommentAnswer, IssueAnswer } from "../src/github.ts";
import type { PublicState, PublicSupplier } from "../src/rules.ts";
import type { Language } from "../src/texts.ts";
import { TEXTS } from "../src/texts.ts";

/** Another one for each browser, so that their tests can run at the same time. */
const PORT = Number(process.env["PORT"] ?? 4321);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.now();
const ago = (minutes: number): string => new Date(now - minutes * MINUTE).toISOString();
const author = { login: "octocat", type: "User" };

/** Somebody else's look, with all that a brand can say. */
const HARBO: Brand = {
    credit: false,
    font: "../../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
    icon: "icon.svg",
    light: { accent: "#0b5d5e", background: "#fbf6ec", text: "#1d2b2a" },
    logo: "logo.svg",
    logoHasName: true,
};
const LOGO = {
    data: {
        hasCredit: true,
        logo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>`,
    },
    files: {},
};

type Parts = [id: string, name: string, more?: { about?: string; group?: string; link?: string }][];

const PARTS: Parts = [
    ["site", "Website and apps"],
    ["chats", "Chats and account"],
    ["models", "AI models"],
    ["documents", "Reading documents"],
    ["browsing", "Browsing the web"],
    ["search", "Knowledge search"],
];

/** A larger product, with groups. */
const MANY: Parts = [
    ["site", "Website", { about: "The start page, prices and the help pages.", link: "https://example.com" }],
    ["chats", "Sign-in and account", { about: "Signing in, two steps, passwords and invitations." }],
    ["upload", "Upload", { group: "Files" }],
    ["documents", "Preview", { about: "Pictures, PDF and tables, without a download.", group: "Files" }],
    ["search", "Search in files", { group: "Files" }],
    ["mail", "E-mail", { group: "Messages" }],
    ["push", "On the phone", { group: "Messages" }],
    ["hooks", "Webhooks", { group: "Messages" }],
    ["billing", "Payments and invoices"],
];

const page = (id: string, language: Language, parts = PARTS): ResolvedPage & { answer: string } => {
    const address = `http://localhost:${String(PORT)}/${id}/`;
    const resolved = resolvePage({
        checker: address,
        contact: "mailto:help@example.com",
        home: "https://example.com",
        id,
        language,
        name: "Example",
        parts: parts.map(([part, name, more]) => ({ check: http("https://example.com"), id: part, name, ...more })),
        posts: { authors: [author.login], repository: "example/status" },
        timeZone: "Europe/Berlin",
        url: address,
    });

    return { ...resolved, answer: `${address}${id}.json` };
};

const issue = (number: number, title: string, body: string, from: number, to: number | null): IssueAnswer => ({
    body,
    closed_at: to === null ? null : ago(to),
    created_at: ago(from),
    number,
    state: to === null ? "open" : "closed",
    title,
    user: author,
});

const day = 24 * 60;
const PAST = [
    issue(
        3,
        "Sign-in failed for some people",
        "### What happens\n\nA new version had a mistake in the sign-in page. We went back to the version before it.\n\n### Parts\n\nChats and account",
        18 * day + 18,
        18 * day,
    ),
    issue(
        2,
        "Documents were read slowly",
        "### What happens\n\nToo many large files came in at once. We gave the reader **more room**.\n\n### Parts\n\nReading documents",
        46 * day + 41,
        46 * day,
    ),
    issue(1, "Chats could not be opened", "A long time ago.", 120 * day + 60, 120 * day),
];
const OPEN = issue(
    5,
    "AI answers are slow",
    "### What happens\n\nAnswers can take over a minute or stop. We are looking for the cause.\n\n### Parts\n\nAI models",
    32,
    null,
);
const NOTE = {
    body: "### What happens\n\nYour mail provider holds some letters back. Look into the spam folder.\n\n### How bad\n\nNote",
    title: "E-mails to one provider arrive late",
};
const COMMENTS: CommentAnswer[] = [
    {
        body: "We found it. One model provider answers slowly. Other models work, so pick another one in the chat until this is over.",
        created_at: ago(7),
        issue_url: "https://api.github.com/repos/example/status/issues/5",
        user: author,
    },
];
const work = (from: number, to: number): IssueAnswer =>
    issue(
        4,
        "Database",
        `### Starts\n\n${ago(from)}\n\n### Ends\n\n${ago(to)}\n\n### Parts\n\nChats and account\n\n### What happens\n\nChats can be read but not written.`,
        3 * day,
        null,
    );

type States = Partial<Record<string, PublicState>>;

const answer = (states: States, { checkedAt = ago(0), days = 90, from = PARTS }: { checkedAt?: string; days?: number; from?: Parts } = {}) => ({
    checkedAt,
    parts: from.map(([id, name]) => ({
        days: Array.from({ length: days }, (_, index) => {
            const at = days - 1 - index;

            return {
                checked: 1440,
                day: new Date(now - at * DAY).toISOString().slice(0, 10),
                down: (id === "chats" && at === 18 ? 18 : 0) + (id === "push" && at === 9 ? 95 : 0),
                slow: (id === "documents" && at === 46 ? 41 : 0) + (at === 0 && states[id] === "slow" ? 32 : 0),
            };
        }),
        id,
        name,
        since: ago(32),
        state: states[id] ?? "works",
    })),
});

const SCENES: Record<
    string,
    {
        answer?: ReturnType<typeof answer> & { suppliers?: PublicSupplier[] };
        brand?: BrandFiles;
        comments?: CommentAnswer[];
        issues: IssueAnswer[];
        language?: Language;
        parts?: Parts;
    }
> = {
    brand: {
        answer: answer({ models: "slow" }),
        brand: await readBrand(HARBO, join(import.meta.dirname, "brand")),
        comments: COMMENTS,
        issues: [OPEN, ...PAST],
    },
    // Only this one look, whatever the device wants.
    dark: { answer: answer({}), brand: await readBrand({ look: "dark" }), issues: PAST },
    down: { answer: answer({ documents: "down" }), issues: PAST },
    groups: { answer: answer({ documents: "slow" }, { from: MANY }), issues: PAST, parts: MANY },
    first: { answer: answer(Object.fromEntries(PARTS.map(([id]) => [id, "unknown"])), { days: 0 }), issues: [] },
    note: { answer: answer({}), issues: [{ ...OPEN, ...NOTE }, ...PAST] },
    new: { answer: answer({}, { days: 5 }), issues: [] },
    planned: { answer: answer({ chats: "planned" }), issues: [work(20, -40), ...PAST] },
    silent: { issues: PAST },
    slow: { answer: answer({ models: "slow" }), comments: COMMENTS, issues: [OPEN, ...PAST] },
    supplier: {
        answer: { ...answer({ models: "slow" }), suppliers: [{ home: "https://status.supplier.example/", name: "The model provider" }] },
        issues: PAST,
    },
    unknown: { answer: answer({ search: "unknown" }), issues: PAST },
    works: { answer: answer({}), issues: [work(-2 * day, -2 * day - 60), ...PAST] },
    // Every language there is, with most of what a page can say.
    ...Object.fromEntries(
        (Object.keys(TEXTS) as Language[])
            .filter((language) => language !== "en")
            .map((language) => [
                language.toLowerCase(),
                { answer: answer({ models: "slow" }), comments: COMMENTS, issues: [work(-2 * day, -2 * day - 60), OPEN, ...PAST], language },
            ]),
    ),
};

const TYPES: Record<string, string> = {
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".json": "application/json",
    ".woff2": "font/woff2",
    ".xml": "application/atom+xml",
};

const { values } = parseArgs({ options: { write: { type: "string" } } });
const out = resolve(values.write ?? join(tmpdir(), `plainstatus-demo-${String(PORT)}`));
const { render } = (await import(new URL("../dist/page/server.js", import.meta.url).href)) as { render: Render };

for (const [id, scene] of Object.entries(SCENES)) {
    const { files } = buildSite(
        page(id, scene.language ?? "en", scene.parts),
        { comments: scene.comments ?? [], issues: scene.issues },
        { brand: scene.brand ?? LOGO, now, render },
    );

    await writeSite(join(out, id), join(import.meta.dirname, "../dist/page/assets"), {
        ...files,
        ...(scene.answer && { [`${id}.json`]: JSON.stringify(scene.answer) }),
    });
}

if (values.write === undefined) {
    createServer(async ({ url = "/" }, response) => {
        const { pathname } = new URL(url, "http://localhost");
        const file = resolve(join(out, pathname.endsWith("/") ? `${pathname}index.html` : pathname));

        if (pathname === "/") {
            response.setHeader("content-type", "text/html; charset=utf-8");
            response.end(
                Object.keys(SCENES)
                    .map((id) => `<p><a href="/${id}/">${id}</a></p>`)
                    .join(""),
            );

            return;
        }

        try {
            const content = file.startsWith(out) ? await readFile(file) : undefined;

            response.writeHead(content ? 200 : 404, { "content-type": TYPES[extname(file)] ?? "text/plain" });
            response.end(content);
        } catch {
            response.writeHead(404).end();
        }
    }).listen(PORT, "127.0.0.1", () => {
        console.log(`http://localhost:${String(PORT)}/`);
    });
}
