/** Runs in the build: turns the posts into finished HTML, so the page says something before, and without, any script. */
import { renderToString } from "preact-render-to-string";

import type { PageData } from "../src/page.ts";
import { TEXTS } from "../src/texts.ts";
import { createClock } from "./clock.ts";
import { dotFor } from "./dot.ts";
import { Page } from "./page.tsx";

const escape = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

export const render = (data: PageData, builtAt: number): string => {
    const texts = TEXTS[data.language];
    const title = `${data.name} ${texts.status}`;
    const source = JSON.stringify({ builtAt, data }).replaceAll("<", String.raw`\u003c`);
    // Only its own files, and the one address it asks. The bars' heights are set by the script, which this allows.
    const policy = `default-src 'none'; connect-src ${new URL(data.answer).origin}; font-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'`;

    return `<!doctype html>
<html lang="${data.language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escape(policy)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<title>${escape(data.view === "archive" ? `${texts.archiveTitle} · ${title}` : title)}</title>
<meta name="description" content="${escape(texts.about(data.name))}">
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(texts.about(data.name))}">
<meta property="og:url" content="${escape(data.url)}">
<link rel="icon" href="${escape(dotFor("unknown"))}">
<link rel="stylesheet" href="./assets/page.css">
<link rel="alternate" type="application/atom+xml" title="${escape(title)}" href="./feed.xml">
<script type="module" src="./assets/page.js"></script>
</head>
<body>
<div id="page">${renderToString(<Page answer="asking" clock={createClock(data.language, data.timeZone, builtAt)} data={data} now={builtAt} />)}</div>
<script type="application/json" id="data">${source}</script>
</body>
</html>
`;
};
