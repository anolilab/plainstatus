import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";

import type { PageData, PagePart } from "../src/page.ts";
import type { PublicStatus } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import type { Row } from "./bars.tsx";
import { Bars, DAYS, SHORT } from "./bars.tsx";
import { Chevron } from "./chevron.tsx";
import type { Clock } from "./clock.ts";
import { Sign } from "./sign.tsx";

interface Properties {
    clock: Clock;
    data: PageData;
    isAsking: boolean;
    now: number;
    status: PublicStatus | undefined;
}

type State = PublicStatus["parts"][number]["state"];

/** A group is as bad as its worst part. */
const WORST: State[] = ["down", "slow", "unknown", "planned", "works"];

const LINE = "flex min-h-6 items-start justify-between gap-3 text-[0.9375rem]";
const ROW = "border-b border-line pb-[18px] last:border-0";

/** Parts of a group stand where its first one does. */
const groupParts = (parts: PagePart[]): (PagePart | { name: string; parts: PagePart[] })[] =>
    parts.flatMap((part, index): (PagePart | { name: string; parts: PagePart[] })[] => {
        if (part.group === undefined) {
            return [part];
        }

        const members = parts.filter(({ group }) => group === part.group);

        return parts.findIndex(({ group }) => group === part.group) === index ? [{ name: part.group, parts: members }] : [];
    });

const stateOf = (status: PublicStatus | undefined, id: string): State => status?.parts.find((entry) => entry.id === id)?.state ?? "unknown";

const rowOf = (status: PublicStatus | undefined, { id, name }: PagePart): Row => {
    return { days: status?.parts.find((entry) => entry.id === id)?.days ?? [], id, name };
};

const Mark = ({ children, isAsking, state }: { children: ComponentChildren; isAsking: boolean; state: State }) =>
    isAsking ? <span class="text-quiet">…</span> : <Sign tone={state}>{children}</Sign>;

const Part = ({ isInGroup = false, part, ...shared }: Properties & { isInGroup?: boolean; part: PagePart }) => {
    const { clock, data, isAsking, now, status } = shared;
    const state = stateOf(status, part.id);
    // Only the words are set in. The bars keep their width, so a day stands at the same place in every row.
    const inset = isInGroup ? "ps-5" : "";

    return (
        <li class={`${ROW} pt-4`}>
            <div class={`${LINE} ${inset}`}>
                <span class="min-w-0 font-medium wrap-anywhere">{part.name}</span>
                <Mark isAsking={isAsking} state={state}>
                    {TEXTS[data.language].states[state]}
                </Mark>
            </div>
            {part.about !== undefined && <p class={`max-w-[62ch] text-[0.8125rem] leading-[1.45] text-pretty text-quiet ${inset}`}>{part.about}</p>}
            {/* Room for them while it asks. Without an answer there is nothing to draw. */}
            {(isAsking || status) && (
                <div class="mt-2.5">
                    <Bars clock={clock} data={data} name={part.name} now={now} rows={[rowOf(status, part)]} />
                </div>
            )}
        </li>
    );
};

/**
 * Closed it is one row for all its parts. The first answer opens it when one of them is in trouble. After that only the visitor does: the page must
 * not move while someone reads.
 */
const Group = ({ name, parts, ...shared }: Properties & { name: string; parts: PagePart[] }) => {
    const { clock, data, isAsking, now, status } = shared;
    const texts = TEXTS[data.language];
    const [choice, setChoice] = useState<boolean>();
    const states = parts.map(({ id }) => stateOf(status, id));
    const worst = WORST.find((state) => states.includes(state)) ?? "unknown";
    const count = states.filter((state) => state === worst).length;
    const startsOpen = useRef<boolean>(undefined);

    if (!isAsking) {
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
                        {name}
                        <Chevron class="ms-1.5 inline-block align-[-0.2em] group-open:rotate-180" />
                    </span>
                    <Mark isAsking={isAsking} state={worst}>
                        {count === states.length ? texts.states[worst] : texts.someOf(count, states.length, texts.states[worst])}
                    </Mark>
                </summary>
                <ul class="[&>li:first-child]:pt-2 [&>li:last-child]:pb-0">
                    {parts.map((part) => (
                        <Part isInGroup key={part.id} part={part} {...shared} />
                    ))}
                </ul>
            </details>
            <div class="peer-open:hidden">
                {(isAsking || status) && <Bars clock={clock} data={data} name={name} now={now} rows={parts.map((part) => rowOf(status, part))} />}
            </div>
        </li>
    );
};

export const Parts = (shared: Properties) => {
    const texts = TEXTS[shared.data.language];

    return (
        <section>
            <ul class="border-t border-line">
                {groupParts(shared.data.parts).map((entry) =>
                    "parts" in entry ? (
                        <Group key={`group-${entry.name}`} name={entry.name} parts={entry.parts} {...shared} />
                    ) : (
                        <Part key={entry.id} part={entry} {...shared} />
                    ),
                )}
            </ul>
            {(shared.isAsking || shared.status) && (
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
