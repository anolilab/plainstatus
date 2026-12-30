import type { ComponentChildren } from "preact";

import type { PageData, Post } from "../src/page.ts";
import { isOver, minutesOf } from "../src/page.ts";
import type { Day, PublicStatus } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import type { Clock } from "./clock.ts";
import { Prose } from "./prose.tsx";
import type { Answer, Tone } from "./say.ts";
import { say } from "./say.ts";

const DAYS = 90;
const SHORT = 30;
const DAY = 24 * 60 * 60_000;

const TONES: Record<Tone, string> = { down: "text-bad", planned: "text-quiet", slow: "text-warn", unknown: "text-quiet", works: "text-ok" };

const SIGNS: Record<Tone, ComponentChildren> = {
    down: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM7.3 7.3l5.4 5.4m0-5.4-5.4 5.4" />,
    planned: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm0 3.7V10l2.6 1.7" />,
    slow: <path d="M10 3 2.6 16h14.8L10 3Zm0 5v3.6m0 2.3v.1" />,
    unknown: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM8 8a2 2 0 1 1 2.8 1.9c-.5.3-.8.6-.8 1.3m0 2.3v.1" />,
    works: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm-3.2 7.8 2.2 2.2 4.3-4.6" />,
};

const Sign = ({ children, tone }: { children: ComponentChildren; tone: Tone }) => (
    <span class={`inline-flex items-center gap-1.5 whitespace-nowrap ${TONES[tone]}`}>
        <svg
            aria-hidden="true"
            class="size-[18px] flex-none fill-none stroke-current stroke-[1.6] [stroke-linecap:round] [stroke-linejoin:round]"
            viewBox="0 0 20 20"
        >
            {SIGNS[tone]}
        </svg>
        {children}
    </span>
);

const Time = ({ children, value }: { children: ComponentChildren; value: string }) => (
    <time class="tabular-nums" dateTime={value}>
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
            <a
                class="inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-edge px-3.5 font-medium no-underline hover:bg-step"
                href="./feed.xml"
            >
                <svg aria-hidden="true" class="size-4 flex-none fill-none stroke-current stroke-[1.7] [stroke-linecap:round]" viewBox="0 0 16 16">
                    <path d="M3 8.2A4.8 4.8 0 0 1 7.8 13M3 3.6A9.4 9.4 0 0 1 12.4 13M3.4 12.6h.1" />
                </svg>
                <span class="max-[22rem]:hidden">{texts.feed}</span>
                <span class="min-[22.01rem]:hidden">{texts.feedShort}</span>
            </a>
        </header>
    );
};

const Say = ({ answer, clock, data, now }: { answer: Answer; clock: Clock; data: PageData; now: number }) => {
    const said = say(data, answer, clock, now);

    return (
        <section aria-live="polite" class="pt-11 pb-9">
            {said.since !== undefined && (
                <div class="mb-3">
                    <Sign tone={said.tone}>
                        {TEXTS[data.language].since} <Time value={said.since}>{clock.moment(said.since)}</Time>
                    </Sign>
                </div>
            )}
            <h1 class="max-w-[12ch] text-[clamp(2.5rem,8.4vw,4.25rem)] leading-[0.98] font-semibold tracking-[-0.05em] text-balance break-words">
                {said.title}
            </h1>
            {said.text !== undefined && <Prose class="mt-[18px] max-w-[54ch] text-[1.0625rem] text-pretty" text={said.text} />}
            {said.detail !== undefined && said.detail !== "" && <p class="mt-2 text-[0.9375rem] text-quiet">{said.detail}</p>}
            <noscript>
                <p class="mt-2 text-[0.9375rem] text-quiet">{TEXTS[data.language].noScript}</p>
            </noscript>
        </section>
    );
};

/** Grows with the length, but even one minute can be seen. */
const heightOf = (minutes: number): string => `${String(Math.round(Math.max(35, Math.min(1, Math.sqrt(minutes / 1440)) * 100)))}%`;

const Bars = ({ clock, data, days, name, now }: { clock: Clock; data: PageData; days: Day[]; name: string; now: number }) => {
    const texts = TEXTS[data.language];
    const checked = new Map(days.map((day) => [day.day, day]));
    const shown = Array.from({ length: DAYS }, (_, index) => new Date(now - (DAYS - 1 - index) * DAY).toISOString().slice(0, 10));
    const describe = ({ day, down, slow }: Day): string => {
        const date = clock.day(`${day}T12:00:00Z`);

        return [
            ...(down > 0 ? [texts.barDay(date, "down", texts.duration(down))] : []),
            ...(slow > 0 ? [texts.barDay(date, "slow", texts.duration(slow))] : []),
        ].join(", ");
    };
    const problems = days.filter(({ down, slow }) => down + slow > 0);

    return (
        <div
            aria-hidden={days.length === 0}
            aria-label={problems.length === 0 ? texts.barLabel(name, days.length) : `${name}: ${problems.map((day) => describe(day)).join("; ")}`}
            class="mt-2.5 flex h-[26px] items-end gap-0.5"
            role="img"
        >
            {shown.map((date, index) => {
                const day = checked.get(date);
                const bad = day ? day.down + day.slow : 0;

                return (
                    <i
                        // A day that was not checked is a thin line, never a good day.
                        class={`flex-1 overflow-hidden rounded-[1px] bg-bar ${day ? "relative h-full" : "h-[3px]"} ${index < DAYS - SHORT ? "max-[30rem]:hidden" : ""}`}
                        key={date}
                        title={day && bad > 0 ? describe(day) : undefined}
                    >
                        {day && bad > 0 && (
                            <i class={`absolute inset-x-0 bottom-0 ${day.down > 0 ? "bg-bad-fill" : "bg-warn-fill"}`} style={{ height: heightOf(bad) }} />
                        )}
                    </i>
                );
            })}
        </div>
    );
};

const Parts = ({ clock, data, isAsking, now, status }: { clock: Clock; data: PageData; isAsking: boolean; now: number; status: PublicStatus | undefined }) => {
    const texts = TEXTS[data.language];

    return (
        <section>
            <ul class="border-t border-line">
                {data.parts.map(({ id, name }) => {
                    const part = status?.parts.find((entry) => entry.id === id);
                    const state = part?.state ?? "unknown";

                    return (
                        <li class="border-b border-line pt-4 pb-[18px] last:border-0" key={id}>
                            <div class="flex min-h-6 items-center justify-between gap-3 text-[0.9375rem]">
                                <span class="font-medium">{name}</span>
                                {isAsking ? <span class="text-quiet">…</span> : <Sign tone={state}>{texts.states[state]}</Sign>}
                            </div>
                            {/* Room for them while it asks. Without an answer there is nothing to draw. */}
                            {(isAsking || status) && <Bars clock={clock} data={data} days={part?.days ?? []} name={name} now={now} />}
                        </li>
                    );
                })}
            </ul>
            {(isAsking || status) && (
                <div class="flex justify-between gap-3 pb-[26px] text-[0.8125rem] text-quiet">
                    <span class="whitespace-nowrap max-[30rem]:hidden">{texts.daysAgo(DAYS)}</span>
                    <span class="whitespace-nowrap min-[30.01rem]:hidden">{texts.daysAgo(SHORT)}</span>
                    <span class="text-center">{texts.colouredDay}</span>
                    <span>{texts.startedToday}</span>
                </div>
            )}
        </section>
    );
};

const When = ({ clock, data, now, post }: { clock: Clock; data: PageData; now: number; post: Post }) => {
    const texts = TEXTS[data.language];

    if (post.kind === "planned" && !isOver(post, now)) {
        return (
            <>
                <Time value={post.startsAt}>{`${clock.day(post.startsAt)}, ${clock.time(post.startsAt)}`}</Time>
                {post.endsAt === null ? (
                    `. ${texts.endUnknown}`
                ) : (
                    <>
                        {` ${texts.to} `}
                        <Time value={post.endsAt}>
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
            <Time value={post.startsAt}>{clock.day(post.startsAt)}</Time>
            {`, ${isOver(post, now) ? texts.duration(minutesOf(post, now)) : texts.stillOpen}`}
        </>
    );
};

const PostView = ({ clock, data, now, post }: { clock: Clock; data: PageData; now: number; post: Post }) => (
    <article class="border-b border-line py-[18px] last:border-0 last:pb-0" id={`post-${String(post.number)}`}>
        <h3 class="inline font-semibold break-words">{post.title}</h3>{" "}
        <span class="text-sm text-quiet">
            <When clock={clock} data={data} now={now} post={post} />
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
                class="mt-1 max-w-[62ch] text-pretty break-words"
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
            <footer class="flex flex-wrap justify-between gap-x-5 gap-y-1.5 border-t border-line py-[18px] text-sm text-quiet">
                {data.view === "archive" ? (
                    <a href="./">{texts.back}</a>
                ) : (
                    <span>
                        {texts.checked}{" "}
                        {typeof status?.checkedAt === "string" && (
                            <>
                                {texts.lastCheck} <Time value={status.checkedAt}>{clock.moment(status.checkedAt)}</Time> {clock.zone}.
                            </>
                        )}
                    </span>
                )}
                {data.home !== undefined && <a href={data.home}>{texts.open(data.name)}</a>}
            </footer>
        </div>
    );
};
