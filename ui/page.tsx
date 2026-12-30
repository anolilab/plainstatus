import type { ComponentChildren } from "preact";

import type { PageData, Post } from "../src/page.ts";
import { isOver, minutesOf } from "../src/page.ts";
import { TEXTS } from "../src/texts.ts";
import { Chevron } from "./chevron.tsx";
import type { Clock } from "./clock.ts";
import { Credit } from "./credit.tsx";
import { Parts } from "./parts.tsx";
import { Prose } from "./prose.tsx";
import type { Answer } from "./say.ts";
import { say } from "./say.ts";
import { Sign } from "./sign.tsx";
import { Subscribe } from "./subscribe.tsx";

const Time = ({ children, clock, value }: { children: ComponentChildren; clock: Clock; value: string }) => (
    <time class="tabular-nums" dateTime={value} title={clock.full(value)}>
        {children}
    </time>
);

const Header = ({ data }: { data: PageData }) => {
    const texts = TEXTS[data.language];

    return (
        <header class="flex items-center justify-between gap-4 py-[18px] text-[0.9375rem]">
            <a class="inline-flex items-center gap-2 font-semibold no-underline" href="./">
                {data.logo !== undefined && (
                    // The owner's own file, read by their own build. Posts never come here.
                    <span aria-hidden="true" class="[&>svg]:h-4 [&>svg]:w-auto" dangerouslySetInnerHTML={{ __html: data.logo }} />
                )}
                <span>
                    {data.name} <span class="font-normal text-quiet">{texts.status}</span>
                </span>
            </a>
            <Subscribe data={data} />
        </header>
    );
};

const Say = ({ answer, clock, data, now }: { answer: Answer; clock: Clock; data: PageData; now: number }) => {
    const texts = TEXTS[data.language];
    const said = say(data, answer, clock, now);
    const isBadNow = said.tone === "down" || said.tone === "slow";

    return (
        <section class="pt-11 pb-9">
            {said.since !== undefined && (
                <div class="mb-3">
                    <Sign tone={said.tone}>
                        {texts.since}{" "}
                        <Time clock={clock} value={said.since}>
                            {clock.moment(said.since)}
                        </Time>
                        {isBadNow && `, ${texts.duration(Math.max(1, Math.round((now - Date.parse(said.since)) / 60_000)))}`}
                    </Sign>
                </div>
            )}
            {/* Only this is read out when it changes: the minutes beside it change all the time. */}
            <h1
                aria-live="polite"
                class="max-w-[12ch] text-[clamp(2.5rem,8.4vw,4.25rem)] leading-[0.98] font-semibold tracking-[-0.05em] text-balance wrap-anywhere"
            >
                {said.title}
            </h1>
            {said.text !== undefined && <Prose class="mt-[18px] max-w-[54ch] text-[1.0625rem] text-pretty" text={said.text} />}
            {said.detail !== undefined && said.detail !== "" && <p class="mt-2 text-[0.9375rem] text-quiet">{said.detail}</p>}
            {data.contact !== undefined && said.tone === "works" && (
                <p class="mt-2 text-[0.9375rem]">
                    <a href={data.contact}>{texts.contact}</a>
                </p>
            )}
            <noscript>
                <p class="mt-2 text-[0.9375rem] text-quiet">{texts.noScript}</p>
            </noscript>
        </section>
    );
};

const When = ({ clock, data, now, post }: { clock: Clock; data: PageData; now: number; post: Post }) => {
    const texts = TEXTS[data.language];

    if (post.kind === "planned" && !isOver(post, now)) {
        return (
            <>
                <Time clock={clock} value={post.startsAt}>{`${clock.day(post.startsAt)}, ${clock.time(post.startsAt)}`}</Time>
                {post.endsAt === null ? (
                    `. ${texts.endUnknown}`
                ) : (
                    <>
                        {` ${texts.to} `}
                        <Time clock={clock} value={post.endsAt}>
                            {clock.day(post.endsAt) === clock.day(post.startsAt)
                                ? clock.time(post.endsAt)
                                : `${clock.day(post.endsAt)}, ${clock.time(post.endsAt)}`}
                        </Time>
                        {` ${clock.zone}`}
                    </>
                )}
            </>
        );
    }

    return (
        <>
            <Time clock={clock} value={post.startsAt}>
                {clock.day(post.startsAt)}
            </Time>
            {`, ${isOver(post, now) ? texts.duration(minutesOf(post, now)) : texts.stillOpen}`}
        </>
    );
};

const PostView = ({ clock, data, now, post }: { clock: Clock; data: PageData; now: number; post: Post }) => (
    <article class="border-b border-line py-[18px] last:border-0 last:pb-0" id={`post-${String(post.number)}`}>
        <h3 class="inline font-semibold wrap-anywhere">
            <a class="no-underline hover:underline" href={`#post-${String(post.number)}`}>
                {post.title}
            </a>
        </h3>{" "}
        <span class="text-sm text-quiet">
            {post.parts.length > 0 &&
                `${data.parts
                    .filter(({ id }) => post.parts.includes(id))
                    .map(({ name }) => name)
                    .join(", ")}, `}
            <When clock={clock} data={data} now={now} post={post} />
        </span>
        {post.updates.map(({ at, text }) => (
            <Prose
                before={
                    post.updates.length > 1 && (
                        <span class="text-sm text-quiet">
                            <Time clock={clock} value={at}>
                                {clock.moment(at)}
                            </Time>{" "}
                        </span>
                    )
                }
                class="mt-1 max-w-[62ch] text-pretty wrap-anywhere"
                key={at}
                text={text}
            />
        ))}
    </article>
);

const Posts = ({
    children,
    empty,
    title,
    ...rest
}: {
    children?: ComponentChildren;
    clock: Clock;
    data: PageData;
    empty?: string;
    now: number;
    posts: Post[];
    title: string;
}) => (
    <section class="border-t border-line pt-[34px] pb-10">
        <h2 class="mb-2 text-lg leading-[1.3] font-semibold tracking-[-0.02em]">{title}</h2>
        {rest.posts.length === 0 && <p class="mt-2 text-sm text-quiet">{empty}</p>}
        {rest.posts.map((post) => (
            <PostView clock={rest.clock} data={rest.data} key={post.number} now={rest.now} post={post} />
        ))}
        {children}
    </section>
);

export const Page = ({ answer, clock, data, now }: { answer: Answer; clock: Clock; data: PageData; now: number }) => {
    const texts = TEXTS[data.language];
    const status = typeof answer === "object" ? answer : undefined;
    const isAhead = (post: Post): boolean => post.kind === "planned" && !isOver(post, now);
    const ahead = data.posts.filter((post) => isAhead(post)).toReversed();
    const behind = data.posts.filter((post) => !isAhead(post)).toSorted((a, b) => Number(isOver(a, now)) - Number(isOver(b, now)));
    const shared = { clock, data, now };

    return (
        <div class="mx-auto max-w-[940px] px-[clamp(20px,5vw,40px)]">
            <Header data={data} />
            <main>
                {data.view === "archive" ? (
                    <>
                        <h1 class="pt-11 pb-9 text-[clamp(2rem,6vw,3rem)] leading-none font-semibold tracking-[-0.04em] text-balance">{texts.archiveTitle}</h1>
                        <Posts {...shared} empty={texts.nothingYet} posts={data.posts} title={texts.happened} />
                    </>
                ) : (
                    <>
                        <Say answer={answer} {...shared} />
                        <Parts isAsking={answer === "asking"} status={status} {...shared} />
                        {ahead.length > 0 && <Posts {...shared} posts={ahead} title={texts.planned} />}
                        <Posts {...shared} empty={texts.nothingYet} posts={behind} title={texts.happened}>
                            {data.hasArchive && (
                                <p class="mt-6">
                                    <a href="./archive.html">{texts.archive}</a>
                                </p>
                            )}
                        </Posts>
                    </>
                )}
            </main>
            <footer>
                <div class="flex flex-wrap justify-between gap-x-5 gap-y-1.5 border-t border-line py-[18px] text-sm text-quiet">
                    {data.view === "archive" ? (
                        <a href="./">{texts.back}</a>
                    ) : (
                        <span>
                            {texts.checked}{" "}
                            {typeof status?.checkedAt === "string" && (
                                <>
                                    {texts.lastCheck}{" "}
                                    <Time clock={clock} value={status.checkedAt}>
                                        {clock.moment(status.checkedAt)}
                                    </Time>{" "}
                                    {clock.zone}.
                                </>
                            )}
                        </span>
                    )}
                    {data.home !== undefined && <a href={data.home}>{texts.open(data.name)}</a>}
                </div>
                {data.view === "now" && (
                    <details class="group pb-3 text-sm text-quiet">
                        <summary class="flex min-h-8 w-fit pointer-coarse:min-h-11 cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
                            {texts.howQuestion}
                            <Chevron class="group-open:rotate-180" />
                        </summary>
                        <p class="mt-1 max-w-[62ch] text-pretty">{texts.howAnswer}</p>
                    </details>
                )}
                {data.hasCredit && <Credit language={data.language} />}
            </footer>
        </div>
    );
};
