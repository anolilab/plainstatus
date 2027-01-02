/** The Atom feed. */
import type { ResolvedPage } from "./config.ts";
import { escapeMarkup } from "./escape.ts";
import { readableTime } from "./incident-text.ts";
import { durationIn } from "./locale.ts";
import type { Post } from "./page.ts";
import { isCalledOff, isOver, minutesOf } from "./page.ts";
import { TEXTS } from "./texts.ts";

/** Not allowed in XML at all. */
// eslint-disable-next-line no-control-regex -- these are what is looked for.
const CONTROL = /[\u{0}-\u{8}\v\f\u{E}-\u{1F}]/gu;

const escape = (text: string): string => escapeMarkup(text.replaceAll(CONTROL, ""));

const POSTS = 50;

/** When a post last said something new: an end that is still to come is not news. */
const changedAt = ({ endsAt, startsAt, updates }: Post, now: number): string => {
    const past = [endsAt, updates[0]?.at].filter((time): time is string => typeof time === "string" && Date.parse(time) <= now);

    return past.toSorted((a, b) => a.localeCompare(b)).at(-1) ?? (Date.parse(startsAt) <= now ? startsAt : new Date(now).toISOString());
};

/** A reader shows only what an entry says, so it must say when. */
const whenOf = (page: ResolvedPage, post: Post, now: number): string => {
    const texts = TEXTS[page.language];
    const time = (at: string): string => readableTime(page, Date.parse(at));

    if (isCalledOff(post)) {
        return `${time(post.startsAt)}, ${texts.called_off()}.`;
    }

    if (post.kind === "planned") {
        const again = post.repeats ? ` ${texts[`repeats_${post.repeats.every}`]()}.` : "";

        return post.endsAt === null ? `${time(post.startsAt)}. ${texts.end_unknown()}` : `${time(post.startsAt)} ${texts.to()} ${time(post.endsAt)}.${again}`;
    }

    const weight = post.weight ? `${texts[`weight_${post.weight}`]()}: ` : "";

    return `${weight}${time(post.startsAt)}, ${isOver(post, now) ? durationIn(page.language, minutesOf(post, now)) : texts.still_open()}.`;
};

/** Links lead to the archive: it holds every post for ever, the first page only the last 90 days. */
export const feedOf = (page: ResolvedPage, posts: Post[], now: number): string => {
    const texts = TEXTS[page.language];
    const entries = posts
        .map((post) => {
            return { changed: changedAt(post, now), post };
        })
        .toSorted((a, b) => b.changed.localeCompare(a.changed))
        .slice(0, POSTS);

    return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${page.language}">
  <title>${escape(`${page.name} ${texts.status()}`)}</title>
  <id>${escape(page.url)}</id>
  <link href="${escape(page.url)}"/>
  <link rel="self" type="application/atom+xml" href="${escape(`${page.url}feed.xml`)}"/>
  <updated>${entries[0]?.changed ?? new Date(now).toISOString()}</updated>
  <author><name>${escape(page.name)}</name></author>
${entries
    .map(
        ({ changed, post }) => `  <entry>
    <title>${escape(post.title)}</title>
    <id>${escape(`${page.url}archive.html#post-${String(post.number)}`)}</id>
    <link href="${escape(`${page.url}archive.html#post-${String(post.number)}`)}"/>
    <updated>${changed}</updated>
    <content type="text">${escape([whenOf(page, post, now), ...post.updates.map(({ text }) => text)].join("\n\n"))}</content>
  </entry>`,
    )
    .join("\n")}
</feed>
`;
};
