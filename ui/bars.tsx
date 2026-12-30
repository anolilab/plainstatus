import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { DAY, DAYS_SHOWN } from "../src/limits.ts";
import type { Post } from "../src/page.ts";
import type { Day } from "../src/rules.ts";
import type { LivePart } from "./live.ts";
import { stateWord, useShow } from "./show.ts";

/** Days that fit on a phone. */
export const SHORT = 30;

/** Half of what a finger needs. A bar is narrower, so a tap beside a day with a problem means that day. */
const REACH = 22;

/** Grows with the length, but even one minute can be seen. */
const heightOf = (minutes: number): string => `${String(Math.round(Math.max(35, Math.min(1, Math.sqrt(minutes / 1440)) * 100)))}%`;

const isBad = (day: Day | undefined): day is Day => day !== undefined && day.down + day.slow > 0;

interface Open {
    date: string;
    /** It stays until it is closed. Otherwise it goes with the pointer. */
    isHeld: boolean;
    /** Where the day stands, from 0 to 1. */
    x: number;
}

type Row = Pick<LivePart, "days" | "id" | "name">;

/** The worst of a day. Two parts that failed at once are not added up: nobody waited twice. */
const mergeDays = (rows: Row[]): Map<string, Day> => {
    const merged = new Map<string, Day>();

    const all = rows.flatMap(({ days }) => days);

    for (const day of all) {
        const known = merged.get(day.day);

        merged.set(day.day, {
            checked: Math.max(day.checked, known?.checked ?? 0),
            day: day.day,
            down: Math.max(day.down, known?.down ?? 0),
            slow: Math.max(day.slow, known?.slow ?? 0),
        });
    }

    return merged;
};

const postsOn = (posts: Post[], rows: Row[], date: string, now: number): Post[] => {
    const from = Date.parse(date);

    return posts.filter(
        ({ endsAt, parts, startsAt }) =>
            Date.parse(startsAt) < from + DAY &&
            (endsAt === null ? now : Date.parse(endsAt)) >= from &&
            (parts.length === 0 || rows.some(({ id }) => parts.includes(id))),
    );
};

const Card = ({ date, rows }: { date: string; rows: Row[] }) => {
    const { clock, data, language, now, texts } = useShow();
    const posts = postsOn(data.posts, rows, date, now);
    const days = rows.map(({ days: all, name }) => {
        return { day: all.find((entry) => entry.day === date), name };
    });
    const lines: ComponentChildren[] = days.flatMap(({ day, name }) => {
        if (!isBad(day)) {
            return [];
        }

        const say = (state: "down" | "slow", minutes: number): string =>
            rows.length > 1
                ? `${name}: ${stateWord(texts, state).toLocaleLowerCase(language)}, ${clock.duration(minutes)}`
                : `${stateWord(texts, state)}: ${clock.duration(minutes)}`;

        return [
            ...(day.down > 0 ? [<span class="text-bad">{say("down", day.down)}</span>] : []),
            ...(day.slow > 0 ? [<span class="text-warn">{say("slow", day.slow)}</span>] : []),
        ];
    });

    if (lines.length === 0) {
        lines.push(days.some(({ day }) => day) ? texts.no_problem() : texts.not_checked());
    }

    return (
        <div class="w-max max-w-[min(18rem,80vw)] rounded-lg border border-edge bg-page px-3 py-2 text-sm shadow-[0_4px_16px_rgb(0_0_0/12%)]">
            <p class="font-medium">{clock.date(date)}</p>
            {lines.map((line, index) => (
                <p key={index}>{line}</p>
            ))}
            {posts.map(({ number, title }) => (
                <p class="mt-1 wrap-anywhere" key={number}>
                    <a href={`#post-${String(number)}`}>{title}</a>
                </p>
            ))}
        </div>
    );
};

/** The last days of a part. A day with a problem is a button. Every day answers to a pointer. */
export const Bars = ({ name, rows }: { name: string; /** One part, or all of a group, which then share a row. */ rows: Row[] }) => {
    const { clock, now, texts } = useShow();
    const root = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState<Open>();
    const checked = mergeDays(rows);
    const dates = Array.from({ length: DAYS_SHOWN }, (_, index) => new Date(now - (DAYS_SHOWN - 1 - index) * DAY).toISOString().slice(0, 10));

    const show = (bar: HTMLElement | null | undefined, isHeld: boolean): void => {
        const date = bar?.dataset["day"];
        const width = root.current?.offsetWidth;

        if (bar && width && date) {
            setOpen({ date, isHeld, x: (bar.offsetLeft + bar.offsetWidth / 2) / width });
        }
    };

    // At once, and not after the next picture: a quick second tap would be missed.
    useLayoutEffect(() => {
        if (!open?.isHeld) {
            return undefined;
        }

        const close = ({ target }: Event): void => {
            if (!(target instanceof Node && root.current?.contains(target))) {
                setOpen(undefined);
            }
        };

        document.addEventListener("pointerdown", close);

        return () => {
            document.removeEventListener("pointerdown", close);
        };
    }, [open?.isHeld]);

    const barAt = (event: MouseEvent): HTMLElement | null | undefined => {
        const near = [...(root.current?.querySelectorAll<HTMLElement>("button[data-day]") ?? [])]
            .map((bar) => {
                const { left, width } = bar.getBoundingClientRect();

                return { bar, distance: width === 0 ? Infinity : Math.abs(left + width / 2 - event.clientX) };
            })
            .toSorted((a, b) => a.distance - b.distance)[0];

        // The keyboard clicks without a place.
        const isNear = near !== undefined && near.distance <= REACH;

        return isNear && event.detail > 0 ? near.bar : (event.target as Element).closest<HTMLElement>("[data-day]");
    };

    return (
        <div
            class="relative"
            onClick={(event) => {
                if ((event.target as Element).closest("[data-card]")) {
                    return;
                }

                const bar = barAt(event);

                if (open?.isHeld && open.date === bar?.dataset["day"]) {
                    setOpen(undefined);
                } else {
                    show(bar, true);
                }
            }}
            onFocusOut={({ relatedTarget }) => {
                if (relatedTarget instanceof Node && !root.current?.contains(relatedTarget)) {
                    setOpen(undefined);
                }
            }}
            onKeyDown={({ key }) => {
                if (key === "Escape") {
                    setOpen(undefined);
                }
            }}
            onPointerLeave={() => {
                if (!open?.isHeld) {
                    setOpen(undefined);
                }
            }}
            onPointerMove={(event) => {
                if (!open?.isHeld && event.pointerType === "mouse") {
                    show((event.target as Element).closest<HTMLElement>("[data-day]"), false);
                }
            }}
            ref={root}
        >
            {checked.size > 0 && rows.every(({ days }) => days.every((day) => !isBad(day))) && (
                <p class="sr-only">{texts.bar_label({ days: checked.size, part: name })}</p>
            )}
            <div class="flex h-[26px] items-end gap-0.5">
                {dates.map((date, index) => {
                    const day = checked.get(date);
                    // A day that was not checked is a thin line, never a good day.
                    const look = `relative flex-1 overflow-hidden rounded-[1px] bg-bar ${day ? "h-full" : "h-[3px]"} ${index < DAYS_SHOWN - SHORT ? "max-[30rem]:hidden" : ""} ${open?.date === date ? "outline-2 outline-ink" : ""}`;

                    if (!isBad(day)) {
                        return <i class={look} data-day={date} key={date} />;
                    }

                    const spoken = [
                        ...(day.down > 0 ? [`${texts.state_down()} ${clock.duration(day.down)}`] : []),
                        ...(day.slow > 0 ? [`${texts.state_slow()} ${clock.duration(day.slow)}`] : []),
                    ].join(", ");

                    return (
                        <button
                            aria-expanded={open?.date === date}
                            aria-label={`${name}, ${clock.date(date)}: ${spoken}`}
                            class={`${look} cursor-pointer`}
                            data-day={date}
                            key={date}
                            type="button"
                        >
                            <i
                                class={`absolute inset-x-0 bottom-0 ${day.down > 0 ? "bg-bad-fill" : "bg-warn-fill"}`}
                                style={{ height: heightOf(day.down + day.slow) }}
                            />
                        </button>
                    );
                })}
            </div>
            {open && (
                // It stands under its day and never leaves the row.
                <div
                    class="absolute top-full z-10 pt-2"
                    data-card
                    style={{ left: `${String(open.x * 100)}%`, transform: `translateX(-${String(open.x * 100)}%)` }}
                >
                    <Card date={open.date} rows={rows} />
                </div>
            )}
        </div>
    );
};
