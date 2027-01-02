import type { ComponentChildren } from "preact";

import type { Post } from "../src/page.ts";
import { isCalledOff, isOver, minutesOf } from "../src/page.ts";
import { occurrenceAt } from "../src/planned.ts";
import { Chevron } from "./chevron.tsx";
import { Credit } from "./credit.tsx";
import { LanguageSwitch } from "./language.tsx";
import { joinParts } from "./live.ts";
import { Parts } from "./parts.tsx";
import { Prose } from "./prose.tsx";
import type { Answer } from "./say.ts";
import { say } from "./say.ts";
import type { Scene } from "./show.ts";
import { Show, useOwnLanguage, useShow } from "./show.ts";
import { Sign } from "./sign.tsx";
import { Subscribe } from "./subscribe.tsx";

const Time = ({ children, value }: { children: ComponentChildren; value: string }) => (
    <time class="tabular-nums" dateTime={value} title={useShow().clock.full(value)}>
        {children}
    </time>
);

/** The owner's own file, read by their own build. In the page it takes the colour of the text. A picture may have styles of its own. */
const Logo = ({ name, source }: { /** When the logo is all that says it. */ name?: string; source: string }) => {
    // On a phone a wide one gets smaller, and leaves the button its room.
    const size = name === undefined ? "h-4 flex-none" : "h-6 min-w-0 shrink object-contain object-left";

    if (source.includes("currentColor") && !source.startsWith("data:")) {
        return (
            <span
                aria-hidden={name === undefined}
                aria-label={name}
                class={name === undefined ? "flex-none [&>svg]:h-4 [&>svg]:w-auto" : "min-w-0 shrink [&>svg]:h-6 [&>svg]:max-w-full"}
                dangerouslySetInnerHTML={{ __html: source }}
                role={name === undefined ? undefined : "img"}
            />
        );
    }

    return <img alt={name ?? ""} class={`${size} w-auto`} src={source.startsWith("data:") ? source : `data:image/svg+xml,${encodeURIComponent(source)}`} />;
};

/** The logo and the name, as they stand on top and in the footer. */
const Brand = () => {
    const { data, texts } = useShow();

    return (
        <>
            {data.logo !== undefined && <Logo name={data.logoHasName ? data.name : undefined} source={data.logo} />}
            <span class={data.logoHasName ? "flex-none" : "min-w-0 wrap-anywhere"}>
                {!data.logoHasName && `${data.name} `}
                <span class={`font-normal text-quiet ${data.logoHasName ? "max-[22rem]:sr-only" : ""}`}>{texts.status()}</span>
            </span>
        </>
    );
};

const Header = () => (
    <header class="flex items-center justify-between gap-4 py-[18px] text-[0.9375rem]">
        <a class="flex min-w-0 items-center gap-2 font-semibold no-underline" href="./">
            <Brand />
        </a>
        <span class="flex flex-none items-center gap-1">
            <LanguageSwitch />
            <Subscribe />
        </span>
    </header>
);

const Say = ({ answer }: { answer: Answer }) => {
    const show = useShow();
    const { clock, data, now, texts } = show;
    const said = say(answer, show);
    const own = useOwnLanguage();
    const lang = said.isWritten ? own : undefined;
    const isBadNow = said.tone === "down" || said.tone === "slow";
    // Nothing leads the page yet, and mostly it will be that all works.
    const isWaiting = answer === "asking" && said.tone === "unknown";

    return (
        <section class="pt-11 pb-9">
            {said.since !== undefined && (
                <div class="mb-3">
                    <Sign tone={said.tone}>
                        {texts.since()} <Time value={said.since}>{clock.moment(said.since)}</Time>
                        {isBadNow && `, ${clock.duration(Math.max(1, Math.round((now - Date.parse(said.since)) / 60_000)))}`}
                    </Sign>
                </div>
            )}
            {/* Only this is read out when it changes: the minutes beside it change all the time. */}
            <h1
                aria-live="polite"
                class="max-w-[12ch] text-[clamp(2.5rem,8.4vw,4.25rem)] leading-[0.98] font-semibold tracking-[-0.05em] text-balance wrap-anywhere"
            >
                <span class="grid">
                    <span class="[grid-area:1/1]" lang={lang}>
                        {said.title}
                    </span>
                    {isWaiting && (
                        <span aria-hidden="true" class="invisible [grid-area:1/1]">
                            {texts.works({ name: data.name })}
                        </span>
                    )}
                </span>
            </h1>
            {said.text !== undefined && <Prose class="mt-[18px] max-w-[54ch] text-[1.0625rem] text-pretty" lang={lang} text={said.text} />}
            {said.detail !== undefined && said.detail !== "" && <p class="mt-2 text-[0.9375rem] text-quiet">{said.detail}</p>}
            {typeof answer === "object" &&
                isBadNow &&
                // A checker that was not deployed again does not know of them.
                (answer.suppliers as typeof answer.suppliers | undefined)?.map(({ home, name }) => (
                    <p class="mt-2 text-[0.9375rem]" key={name}>
                        <a href={home}>{texts.supplier_trouble({ name })}</a>
                    </p>
                ))}
            {data.posts
                .filter((post) => post.weight === "note" && !isOver(post, now))
                .map(({ number, title }) => (
                    <p class="mt-2 max-w-[54ch] text-[0.9375rem] text-pretty wrap-anywhere" key={number}>
                        <span class="text-quiet">{texts.weight_note()}:</span>{" "}
                        <a href={`#post-${String(number)}`} lang={own}>
                            {title}
                        </a>
                    </p>
                ))}
            {data.contact !== undefined && said.tone === "works" && (
                <p class="mt-2 text-[0.9375rem]">
                    <a href={data.contact}>{texts.contact()}</a>
                </p>
            )}
            {/* Mostly all works, and then this line comes. It has its room from the start, so nothing moves under a finger. */}
            {data.contact !== undefined && isWaiting && (
                <p aria-hidden="true" class="invisible mt-2 text-[0.9375rem]">
                    {texts.contact()}
                </p>
            )}
            <noscript>
                <p class="mt-2 text-[0.9375rem] text-quiet">{texts.no_script()}</p>
            </noscript>
        </section>
    );
};

const When = ({ post }: { post: Post }) => {
    const { clock, now, texts } = useShow();

    if (post.kind === "planned" && !isOver(post, now)) {
        return (
            <>
                <Time value={post.startsAt}>{`${clock.day(post.startsAt)}, ${clock.time(post.startsAt)}`}</Time>
                {post.endsAt === null ? (
                    `. ${texts.end_unknown()}`
                ) : (
                    <>
                        {` ${texts.to()} `}
                        <Time value={post.endsAt}>
                            {clock.day(post.endsAt) === clock.day(post.startsAt)
                                ? clock.time(post.endsAt)
                                : `${clock.day(post.endsAt)}, ${clock.time(post.endsAt)}`}
                        </Time>
                        {` ${clock.zone(post.endsAt)}`}
                        {post.repeats && `. ${texts[`repeats_${post.repeats.every}`]()}`}
                    </>
                )}
            </>
        );
    }

    const lasted = isOver(post, now) ? clock.duration(minutesOf(post, now)) : texts.still_open();

    return (
        <>
            <Time value={post.startsAt}>{clock.day(post.startsAt)}</Time>
            {`, ${isCalledOff(post) ? texts.called_off() : lasted}`}
        </>
    );
};

const PostView = ({ post }: { post: Post }) => {
    const lang = useOwnLanguage();
    const { clock, data, texts } = useShow();

    return (
        <article class="border-b border-line py-[18px] last:border-0 last:pb-0" id={`post-${String(post.number)}`}>
            <h3 class="inline font-semibold wrap-anywhere" lang={lang}>
                <a class="no-underline hover:underline" href={`#post-${String(post.number)}`}>
                    {post.title}
                </a>
            </h3>{" "}
            <span class="text-sm text-quiet">
                {post.weight && `${texts[`weight_${post.weight}`]()}, `}
                {post.parts.length > 0 &&
                    `${data.parts
                        .filter(({ id }) => post.parts.includes(id))
                        .map(({ name }) => name)
                        .join(", ")}, `}
                <When post={post} />
            </span>
            {post.updates.map(({ at, text }) => (
                <Prose
                    before={
                        post.updates.length > 1 && (
                            <span class="text-sm text-quiet">
                                <Time value={at}>{clock.moment(at)}</Time>{" "}
                            </span>
                        )
                    }
                    class="mt-1 max-w-[62ch] text-pretty wrap-anywhere"
                    key={at}
                    lang={lang}
                    text={text}
                />
            ))}
        </article>
    );
};

const Posts = ({ children, empty, posts, title }: { children?: ComponentChildren; empty?: string; posts: Post[]; title: string }) => (
    <section class="border-t border-line pt-[34px] pb-10">
        <h2 class="mb-2 text-lg leading-[1.3] font-semibold tracking-[-0.02em]">{title}</h2>
        {posts.length === 0 && <p class="mt-2 text-sm text-quiet">{empty}</p>}
        {posts.map((post) => (
            <PostView key={post.number} post={post} />
        ))}
        {children}
    </section>
);

/** The page's width. The footer's shade goes from edge to edge, and what stands on it does not. */
const COLUMN = "mx-auto w-full max-w-[940px] px-[clamp(20px,5vw,40px)]";

/** What every page has: its name on top, and at the bottom the product, `note` and who made this. */
const Frame = ({ children, more, note, scene }: { children: ComponentChildren; more?: ComponentChildren; note: ComponentChildren; scene: Scene }) => {
    const { hasCredit, home, links = [], name } = scene.data;

    return (
        <Show.Provider value={scene}>
            {/* As wide as the window, also below a scrollbar: so nothing moves sideways when one comes. */}
            <div class="flex min-h-dvh w-screen flex-col">
                <div class={`${COLUMN} flex-1`}>
                    <Header />
                    <main>{children}</main>
                </div>
                {/* A brand's accent can be read on the page, but maybe not on this shade, so links have the colour of the text. */}
                <footer class="border-t border-line bg-step text-sm text-quiet [--color-accent:var(--color-ink)]">
                    <div class={`${COLUMN} pt-7 pb-6`}>
                        <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
                            <p class="flex min-w-0 items-center gap-2 text-[0.9375rem] font-semibold text-ink">
                                <Brand />
                            </p>
                            {(home !== undefined || links.length > 0) && (
                                <span class="flex flex-wrap gap-x-5 gap-y-1.5">
                                    {home !== undefined && <a href={home}>{scene.texts.open({ name })}</a>}
                                    {links.map(({ text, url }) => (
                                        <a href={url} key={url} lang={scene.language === scene.data.language ? undefined : scene.data.language}>
                                            {text}
                                        </a>
                                    ))}
                                </span>
                            )}
                        </div>
                        <div class="mt-3.5">
                            {note}
                            {more}
                        </div>
                        {hasCredit && <Credit />}
                    </div>
                </footer>
            </div>
        </Show.Provider>
    );
};

const HowWeCheck = () => {
    const { texts } = useShow();

    return (
        <details class="group">
            <summary class="flex min-h-8 w-fit pointer-coarse:min-h-11 cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
                {texts.how_question()}
                <Chevron class="group-open:rotate-180" />
            </summary>
            <p class="mt-1 text-pretty">{texts.how_answer()}</p>
        </details>
    );
};

const LastCheck = ({ at }: { at: string | null | undefined }) => {
    const { clock, now, texts } = useShow();
    // Before the first answer it takes the room that the time will need.
    const time = at ?? new Date(now).toISOString();

    return (
        <span>
            {texts.checked()}{" "}
            <span aria-hidden={!at} class={at ? undefined : "invisible"}>
                {texts.last_check()} <Time value={time}>{clock.moment(time)}</Time> {clock.zone(time)}.
            </span>
        </span>
    );
};

/** With what repeats at the time it is now: the page can have been built long ago. */
const atItsTime = (scene: Scene): Scene => {
    const posts = scene.data.posts.map((post) => occurrenceAt(post, scene.now));

    // Newest first again, as the build had them.
    return { ...scene, data: { ...scene.data, posts: posts.toSorted((a, b) => b.startsAt.localeCompare(a.startsAt)) } };
};

export const StatusPage = ({ answer, ...built }: Scene & { answer: Answer }) => {
    const scene = atItsTime(built);
    const { data, now, texts } = scene;
    const status = typeof answer === "object" ? answer : undefined;
    const isAhead = (post: Post): boolean => post.kind === "planned" && !isOver(post, now);
    const ahead = data.posts.filter((post) => isAhead(post)).toReversed();
    const behind = data.posts.filter((post) => !isAhead(post)).toSorted((a, b) => Number(isOver(a, now)) - Number(isOver(b, now)));
    const phase = status ? "known" : "none";

    return (
        <Frame more={<HowWeCheck />} note={<LastCheck at={status?.checkedAt} />} scene={scene}>
            <Say answer={answer} />
            <Parts parts={joinParts(data.parts, status)} phase={answer === "asking" ? "asking" : phase} />
            {ahead.length > 0 && <Posts posts={ahead} title={texts.planned()} />}
            <Posts empty={texts.nothing_yet()} posts={behind} title={texts.happened()}>
                {data.hasArchive && (
                    <p class="mt-6">
                        <a href="archive.html">{texts.archive()}</a>
                    </p>
                )}
            </Posts>
        </Frame>
    );
};

/** Every post there is. It asks nobody. */
export const ArchivePage = (built: Scene) => {
    const scene = atItsTime(built);
    const { data, texts } = scene;

    return (
        <Frame note={<a href="./">{texts.back()}</a>} scene={scene}>
            <h1 class="pt-11 pb-9 text-[clamp(2rem,6vw,3rem)] leading-none font-semibold tracking-[-0.04em] text-balance">{texts.archive_title()}</h1>
            <Posts empty={texts.nothing_yet()} posts={data.posts} title={texts.happened()} />
        </Frame>
    );
};
