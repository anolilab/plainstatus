/** The Atom feed. */
import type { PageConfig } from "./config.ts";
import type { Post } from "./page.ts";
import { TEXTS } from "./texts.ts";

const escape = (text: string): string =>
    text
        // Not allowed in XML at all.
        // eslint-disable-next-line no-control-regex -- these are what is looked for.
        .replaceAll(/[\u{0}-\u{8}\v\f\u{E}-\u{1F}]/gu, "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");

const POSTS = 50;

/** When a post last said something new: an end that is still to come is not news. */
const changedAt = ({ endsAt, startsAt, updates }: Post, now: number): string => {
    const past = [endsAt, updates[0]?.at].filter((time): time is string => typeof time === "string" && Date.parse(time) <= now);

    return past.toSorted((a, b) => a.localeCompare(b)).at(-1) ?? (Date.parse(startsAt) <= now ? startsAt : new Date(now).toISOString());
};

/** Links lead to the archive: it holds every post for ever, the first page only the last 90 days. */
export const feedOf = (page: PageConfig, posts: Post[], now: number): string => {
    const base = page.url.endsWith("/") ? page.url : `${page.url}/`;
    const entries = posts
        .map((post) => {
            return { changed: changedAt(post, now), post };
        })
        .toSorted((a, b) => b.changed.localeCompare(a.changed))
        .slice(0, POSTS);

    return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${page.language ?? "en"}">
  <title>${escape(`${page.name} ${TEXTS[page.language ?? "en"].status}`)}</title>
  <id>${escape(base)}</id>
  <link href="${escape(base)}"/>
  <link rel="self" type="application/atom+xml" href="${escape(`${base}feed.xml`)}"/>
  <updated>${entries[0]?.changed ?? new Date(now).toISOString()}</updated>
  <author><name>${escape(page.name)}</name></author>
${entries
    .map(
        ({ changed, post }) => `  <entry>
    <title>${escape(post.title)}</title>
    <id>${escape(`${base}archive.html#post-${String(post.number)}`)}</id>
    <link href="${escape(`${base}archive.html#post-${String(post.number)}`)}"/>
    <updated>${changed}</updated>
    <content type="text">${escape(post.updates.map(({ text }) => text).join("\n\n"))}</content>
  </entry>`,
    )
    .join("\n")}
</feed>
`;
};
