import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";

import { DAYS_SHOWN } from "../src/limits.ts";
import type { PublicState } from "../src/rules.ts";
import { worstOf } from "../src/rules.ts";
import { Bars, SHORT } from "./bars.tsx";
import { Chevron } from "./chevron.tsx";
import type { LivePart } from "./live.ts";
import { stateWord, useOwnLanguage, useShow } from "./show.ts";
import { Sign } from "./sign.tsx";

/** `asking`: not known yet. `none`: there was no answer, so there are no days to draw. */
type Phase = "asking" | "known" | "none";

const LINE = "flex min-h-6 items-start justify-between gap-3 text-[0.9375rem]";
const ROW = "border-b border-line pb-[18px] last:border-0";

const Mark = ({ children, phase, state }: { children: ComponentChildren; phase: Phase; state: PublicState }) =>
    phase === "asking" ? <span class="text-quiet">…</span> : <Sign tone={state}>{children}</Sign>;

const Part = ({ isInGroup = false, part, phase }: { isInGroup?: boolean; part: LivePart; phase: Phase }) => {
    const { texts } = useShow();
    const lang = useOwnLanguage();
    // Only the words are set in. The bars keep their width, so a day stands at the same place in every row.
    const inset = isInGroup ? "ps-5" : "";

    return (
        <li class={`${ROW} pt-4`}>
            <div class={`${LINE} ${inset}`}>
                <span class="min-w-0 font-medium wrap-anywhere" lang={lang}>
                    {part.link === undefined ? part.name : <a href={part.link}>{part.name}</a>}
                </span>
                <Mark phase={phase} state={part.state}>
                    {stateWord(texts, part.state)}
                </Mark>
            </div>
            {part.about !== undefined && (
                <p class={`max-w-[62ch] text-[0.8125rem] leading-[1.45] text-pretty text-quiet ${inset}`} lang={lang}>
                    {part.about}
                </p>
            )}
            {phase !== "none" && (
                <div class="mt-2.5">
                    <Bars name={part.name} rows={[part]} />
                </div>
            )}
        </li>
    );
};

/**
 * Closed it is one row for all its parts. The first answer opens it when one of them is in trouble. After that only the visitor does: the page must
 * not move while someone reads.
 */
const Group = ({ name, parts, phase }: { name: string; parts: LivePart[]; phase: Phase }) => {
    const { texts } = useShow();
    const lang = useOwnLanguage();
    const [choice, setChoice] = useState<boolean>();
    const states = parts.map(({ state }) => state);
    const worst = worstOf(states);
    const count = states.filter((state) => state === worst).length;
    const startsOpen = useRef<boolean>(undefined);

    if (phase !== "asking") {
        startsOpen.current ??= worst === "down" || worst === "slow";
    }

    const isOpen = choice ?? startsOpen.current ?? false;

    return (
        <li class={ROW}>
            <details class="group peer" open={isOpen}>
                <summary
                    class={`${LINE} cursor-pointer list-none pt-4 pb-2.5 [&::-webkit-details-marker]:hidden`}
                    onClick={(event) => {
                        event.preventDefault();
                        setChoice(!isOpen);
                    }}
                >
                    <span class="min-w-0 font-medium wrap-anywhere">
                        <span lang={lang}>{name}</span>
                        <Chevron class="ms-1.5 inline-block align-[-0.2em] group-open:rotate-180" />
                    </span>
                    <Mark phase={phase} state={worst}>
                        {count === states.length ? stateWord(texts, worst) : texts.some_of({ all: states.length, count, state: stateWord(texts, worst) })}
                    </Mark>
                </summary>
                <ul class="[&>li:first-child]:pt-2 [&>li:last-child]:pb-0">
                    {parts.map((part) => (
                        <Part isInGroup key={part.id} part={part} phase={phase} />
                    ))}
                </ul>
            </details>
            <div class="peer-open:hidden">{phase !== "none" && <Bars name={name} rows={parts} />}</div>
        </li>
    );
};

/** Parts of a group stand where its first one does. */
// eslint-disable-next-line unicorn/prefer-iterator-to-array -- Safari has it since version 18.4 only.
const groupsOf = (parts: LivePart[]): LivePart[][] => [
    ...Map.groupBy(parts, ({ group, id }) => (group === undefined ? `part ${id}` : `group ${group}`)).values(),
];

export const Parts = ({ parts, phase }: { parts: LivePart[]; phase: Phase }) => {
    const { texts } = useShow();

    return (
        <section>
            <ul class="border-t border-line">
                {groupsOf(parts).map((members) => {
                    const [first] = members;

                    if (!first) {
                        return null;
                    }

                    return first.group === undefined ? (
                        <Part key={first.id} part={first} phase={phase} />
                    ) : (
                        <Group key={`group ${first.group}`} name={first.group} parts={members} phase={phase} />
                    );
                })}
            </ul>
            {phase !== "none" && (
                <div class="flex justify-between gap-3 pb-[26px] text-[0.8125rem] text-quiet">
                    <span class="whitespace-nowrap max-[30rem]:hidden">{texts.days_ago({ days: DAYS_SHOWN })}</span>
                    <span class="whitespace-nowrap min-[30.01rem]:hidden">{texts.days_ago({ days: SHORT })}</span>
                    <span class="text-center">{texts.coloured_day()}</span>
                    <span>{texts.started_today()}</span>
                </div>
            )}
        </section>
    );
};
