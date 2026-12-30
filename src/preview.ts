/** The page on this computer, with made-up results: to see a brand, or a change to the configuration, before anything is online. */
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

import { readBrand } from "./brand.ts";
import type { Render } from "./build.ts";
import { buildSite } from "./build.ts";
import type { ResolvedPage } from "./config.ts";
import { shownParts } from "./config.ts";
import type { IssueAnswer } from "./github.ts";
import { durationOf, readableTime, titleOf } from "./incident-text.ts";
import { DAY, DAYS_SHOWN, MINUTE } from "./limits.ts";
import { LABEL, writeEnd, writeStart } from "./marker.ts";
import type { PublicPart, PublicState, PublicStatus } from "./rules.ts";
import { worstOf } from "./rules.ts";
import { TEXTS } from "./texts.ts";

/** How the first part is. All others work. */
export const SCENES = ["works", "slow", "down", "planned", "unknown"] as const satisfies PublicState[];

const TYPES: Record<string, string> = {
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".js": "text/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".xml": "application/atom+xml",
};

const LASTED = 18;
const DAYS_AGO = 12;

/** A problem as the checker writes it, so it speaks the page's language. */
const pastIssue = (page: ResolvedPage, part: string, now: number): IssueAnswer => {
    const startedAt = now - DAYS_AGO * DAY;
    const incident = { endedAt: startedAt + LASTED * MINUTE, message: "none" as const, parts: [part], post: { state: "none" as const }, startedAt };
    const texts = TEXTS[page.language];
    const body = [
        texts.post_body({ parts: page.parts.find(({ id }) => id === part)?.name ?? "", since: readableTime(page, startedAt) }),
        writeStart(incident),
        texts.post_end({ duration: durationOf(page, incident), since: readableTime(page, incident.endedAt) }),
        writeEnd(incident.endedAt),
    ];

    return {
        body: body.join("\n\n"),
        closed_at: new Date(incident.endedAt).toISOString(),
        created_at: new Date(startedAt).toISOString(),
        labels: [{ name: LABEL }],
        number: 1,
        state: "closed",
        title: titleOf(page, incident),
        user: { login: "preview[bot]", type: "Bot" },
    };
};

const statusOf = (page: ResolvedPage, scene: PublicState, now: number): PublicStatus => {
    const parts = shownParts(page).map(({ id, name }, index): PublicPart => {
        const state = index === 0 ? scene : "works";

        return {
            days: Array.from({ length: DAYS_SHOWN }, (_, day) => {
                const ago = DAYS_SHOWN - 1 - day;
                const isBad = index === 0 && ago === 0;

                return {
                    checked: 1440,
                    day: new Date(now - ago * DAY).toISOString().slice(0, 10),
                    down: (index === 0 && ago === DAYS_AGO ? LASTED : 0) + (isBad && scene === "down" ? 32 : 0),
                    slow: isBad && scene === "slow" ? 32 : 0,
                };
            }),
            id,
            name,
            since: state === "unknown" ? null : new Date(now - 32 * MINUTE).toISOString(),
            state,
        };
    });

    return { checkedAt: new Date(now).toISOString(), parts, state: worstOf(parts.map(({ state }) => state)), suppliers: [] };
};

/** Every file of one scene, made anew for each request: change the configuration and load the page again. */
const filesFor = async (
    page: ResolvedPage,
    scene: (typeof SCENES)[number],
    { address, folder, render }: { address: string; folder: string; render: Render },
): Promise<Record<string, string | Uint8Array>> => {
    const now = Date.now();
    const url = `${address}/${scene}/`;
    const own = { ...page, answer: `${url}status.json`, url };
    const [first] = shownParts(page);
    const { files } = buildSite(
        own,
        { comments: [], issues: first ? [pastIssue(own, first.id, now)] : [] },
        { brand: await readBrand(page.brand, folder), now, render },
    );

    return { ...files, "status.json": JSON.stringify(statusOf(page, scene, now)) };
};

export interface PreviewOptions {
    /** The page's script, style and font. */
    assets: string;
    /** Where the configuration lies. */
    folder: string;
    port: number;
    readPage: () => Promise<ResolvedPage>;
    render: Render;
}

/** One of the page's own files, and no other of this computer. */
const readAsset = async (assets: string, file: string): Promise<Buffer | undefined> => {
    const path = resolve(assets, decodeURIComponent(file).replace("assets/", ""));

    if (!file.startsWith("assets/") || !path.startsWith(assets + sep)) {
        return undefined;
    }

    try {
        return await readFile(path);
    } catch {
        return undefined;
    }
};

export const preview = async ({ assets, folder, port, readPage, render }: PreviewOptions): Promise<{ address: string; server: Server }> => {
    let address = "";
    const answer = async (path: string): Promise<{ content?: string | Uint8Array; location?: string; type?: string }> => {
        const [, name, ...rest] = (path.split("?", 1)[0] ?? "").split("/");
        const scene = SCENES.find((entry) => entry === name);
        const file = rest.join("/") || "index.html";

        if (!scene || rest.length === 0) {
            return { location: `/${scene ?? SCENES[0]}/` };
        }

        const files = await filesFor(await readPage(), scene, { address, folder, render });

        return { content: files[file] ?? (await readAsset(assets, file)), type: TYPES[extname(file)] };
    };
    const server = createServer(async (request, response) => {
        try {
            const { content, location, type = "text/plain" } = await answer(request.url ?? "/");

            if (location === undefined) {
                response.writeHead(content === undefined ? 404 : 200, { "cache-control": "no-store", "content-type": type }).end(content);
            } else {
                response.writeHead(302, { location }).end();
            }
        } catch (error) {
            // A mistake in the configuration is what one looks for here.
            response.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end(error instanceof Error ? error.message : String(error));
        }
    });

    await new Promise<void>((_resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", _resolve);
    });

    const place = server.address();

    address = `http://localhost:${String(typeof place === "object" && place ? place.port : port)}`;

    return { address, server };
};
