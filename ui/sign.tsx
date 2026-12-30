import type { ComponentChildren } from "preact";

import type { PublicState } from "../src/rules.ts";

const TONES: Record<PublicState, string> = { down: "text-bad", planned: "text-quiet", slow: "text-warn", unknown: "text-quiet", works: "text-ok" };

const SIGNS: Record<PublicState, ComponentChildren> = {
    down: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM7.3 7.3l5.4 5.4m0-5.4-5.4 5.4" />,
    planned: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm0 3.7V10l2.6 1.7" />,
    slow: <path d="M10 3 2.6 16h14.8L10 3Zm0 5v3.6m0 2.3v.1" />,
    unknown: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM8 8a2 2 0 1 1 2.8 1.9c-.5.3-.8.6-.8 1.3m0 2.3v.1" />,
    works: <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm-3.2 7.8 2.2 2.2 4.3-4.6" />,
};

export const Sign = ({ children, tone }: { children: ComponentChildren; tone: PublicState }) => (
    <span class={`inline-flex items-center gap-1.5 whitespace-nowrap ${TONES[tone]}`}>
        <svg
            aria-hidden="true"
            class="size-[18px] flex-none fill-none stroke-current stroke-[1.6] [stroke-linecap:round] [stroke-linejoin:round]"
            viewBox="0 0 20 20"
        >
            {SIGNS[tone]}
        </svg>
        <span>{children}</span>
    </span>
);
