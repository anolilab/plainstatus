import { useEffect, useState } from "preact/hooks";

import type { PageData } from "../src/page.ts";
import { TEXTS } from "../src/texts.ts";

const COPIED_FOR = 2000;

const Line = ({ canCopy, language, text }: { canCopy: boolean; language: PageData["language"]; text: string }) => {
    const texts = TEXTS[language];
    const [isCopied, setIsCopied] = useState(false);

    useEffect(() => {
        if (!isCopied) {
            return undefined;
        }

        const timer = setTimeout(() => {
            setIsCopied(false);
        }, COPIED_FOR);

        return () => {
            clearTimeout(timer);
        };
    }, [isCopied]);

    return (
        <div class="mt-2 flex items-center gap-2">
            <code class="min-w-0 flex-1 rounded-md bg-step px-2 py-1.5 font-mono text-xs wrap-anywhere">{text}</code>
            {canCopy && (
                <button
                    class="min-h-9 cursor-pointer rounded-md border border-edge px-3 font-medium hover:bg-step"
                    onClick={async () => {
                        await navigator.clipboard.writeText(text);
                        setIsCopied(true);
                    }}
                    type="button"
                >
                    <span aria-live="polite">{isCopied ? texts.copied : texts.copy}</span>
                </button>
            )}
        </div>
    );
};

/** A feed is a file for programs: whoever clicks is told what to do with it. The browser opens and closes the panel itself, also without a script. */
export const Subscribe = ({ data }: { data: PageData }) => {
    const texts = TEXTS[data.language];
    const [canCopy, setCanCopy] = useState(false);
    const feed = new URL("feed.xml", data.url).href;

    useEffect(() => {
        // Only on a safe address, and only with a script.
        setCanCopy("clipboard" in navigator);
    }, []);

    return (
        <>
            <button
                class="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-edge px-3.5 font-medium whitespace-nowrap hover:bg-step"
                popovertarget="subscribe"
                type="button"
            >
                <svg aria-hidden="true" class="size-4 flex-none fill-none stroke-current stroke-[1.7] [stroke-linecap:round]" viewBox="0 0 16 16">
                    <path d="M3 8.2A4.8 4.8 0 0 1 7.8 13M3 3.6A9.4 9.4 0 0 1 12.4 13M3.4 12.6h.1" />
                </svg>
                <span class="max-[22rem]:hidden">{texts.feed}</span>
                <span class="min-[22.01rem]:hidden">{texts.feedShort}</span>
            </button>
            <div
                aria-label={texts.feed}
                class="absolute top-[4.25rem] right-[calc(max(0px,(100%-940px)/2)+clamp(20px,5vw,40px))] left-auto m-0 w-[min(24rem,calc(100vw-40px))] rounded-xl border border-edge bg-page p-4 text-[0.9375rem] text-ink shadow-[0_8px_28px_rgb(0_0_0/16%)]"
                id="subscribe"
                popover="auto"
                role="dialog"
            >
                <p>{texts.feedHow}</p>
                <Line canCopy={canCopy} language={data.language} text={feed} />
                <p class="mt-4">{texts.feedSlack}</p>
                <Line canCopy={canCopy} language={data.language} text={`/feed subscribe ${feed}`} />
                <p class="mt-4 text-sm text-quiet">
                    <a href="./feed.xml">{texts.feedOpen}</a>
                </p>
            </div>
        </>
    );
};
