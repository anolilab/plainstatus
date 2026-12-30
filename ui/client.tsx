/** Runs in the visitor's browser: asks the checker each minute, and its own address now and then whether there is a new post. Never anyone else. */
import "./styles.css";

import { hydrate } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import type { Built } from "../src/page.ts";
import type { PublicStatus } from "../src/rules.ts";
import type { Texts } from "../src/texts.ts";
import type { Clock } from "./clock.ts";
import { createClock } from "./clock.ts";
import { signFor } from "./dot.ts";
import { ArchivePage, StatusPage } from "./page.tsx";
import type { Answer } from "./say.ts";
import { freshen, isOutdated, say } from "./say.ts";

const EVERY = 60_000;
/** In minutes: how often it looks for new posts, and how often a tab in the background asks at all. Its title and its dot are still seen. */
const SELDOM = 5;
const RETRY_AFTER = 3000;
const TIMEOUT = 10_000;

const ask = async <T,>(address: string): Promise<T> => {
    const response = await fetch(address, { cache: "no-cache", signal: AbortSignal.timeout(TIMEOUT) });

    if (!response.ok) {
        throw new Error("no answer");
    }

    return (await response.json()) as T;
};

/** The first picture is the one that was built. Then the visitor's own clock takes over. */
const useVisitor = ({ builtAt, data }: Built): { clock: Clock; now: number; setNow: (now: number) => void } => {
    const [now, setNow] = useState(builtAt);
    const [zone, setZone] = useState(data.timeZone);

    useEffect(() => {
        setZone(new Intl.DateTimeFormat().resolvedOptions().timeZone);
        setNow(Date.now());
    }, []);

    return { clock: createClock(data.language, zone, now), now, setNow };
};

/** The style was loaded with the page and stays. A new logo could not be seen on the old colours, so both wait for the next visit. */
const withLookOf = ({ data: { icon, logo, logoHasName, look, style } }: Built, { builtAt, data }: Built): Built => {
    return { builtAt, data: { ...data, icon, logo, logoHasName, look, style } };
};

const LiveArchive = ({ built, texts }: { built: Built; texts: Texts }) => {
    const { clock, now } = useVisitor(built);

    return <ArchivePage clock={clock} data={built.data} now={now} texts={texts} />;
};

const LiveStatus = ({ built, texts }: { built: Built; texts: Texts }) => {
    const [{ data }, setBuilt] = useState(built);
    const [answer, setAnswer] = useState<Answer>("asking");
    const heardAt = useRef(0);
    const { clock, now, setNow } = useVisitor(built);

    useEffect(() => {
        let minutes = 0;

        const refresh = async (triesLeft: number): Promise<void> => {
            const startedAt = Date.now();

            // After a while in the background: neither the old answer nor "we cannot check" is true.
            setAnswer((before) => (isOutdated(before, heardAt.current, startedAt) ? "asking" : before));
            setNow(startedAt);

            try {
                const heard = await ask<PublicStatus>(data.answer);

                heardAt.current = Date.now();
                setAnswer(heard);
            } catch {
                if (triesLeft > 0) {
                    setTimeout(async () => {
                        await refresh(triesLeft - 1);
                    }, RETRY_AFTER);

                    return;
                }

                const failedAt = Date.now();
                const nothing = navigator.onLine ? "silent" : "offline";

                // What was heard before stays until it is too old.
                setAnswer((before) => (typeof before === "object" && !isOutdated(before, heardAt.current, failedAt) ? before : nothing));
            }

            setNow(Date.now());
        };
        const readPosts = async (): Promise<void> => {
            try {
                const latest = await ask<Built>("./page.json");

                setBuilt((before) => (latest.builtAt > before.builtAt ? withLookOf(before, latest) : before));
            } catch {
                // The posts that are there stay.
            }
        };
        const look = async (): Promise<void> => {
            if (!document.hidden) {
                await Promise.all([refresh(1), readPosts()]);
            }
        };
        const tick = async (): Promise<void> => {
            minutes += 1;

            const isSeldom = minutes % SELDOM === 0;

            await Promise.all([(!document.hidden || isSeldom) && refresh(1), isSeldom && readPosts()]);
        };

        refresh(1);

        const timer = setInterval(tick, EVERY);

        document.addEventListener("visibilitychange", look);
        addEventListener("online", look);

        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", look);
            removeEventListener("online", look);
        };
    }, [data.answer]);

    const fresh = freshen(answer, now);

    useEffect(() => {
        if (fresh === "asking") {
            return;
        }

        const { title, tone } = say(fresh, { clock, data, now, texts });

        document.title = `${title} ${data.name} ${texts.status()}`;
        document.querySelector("link[rel=icon]")?.setAttribute("href", signFor(tone, data.icon));
    });

    return <StatusPage answer={fresh} clock={clock} data={data} now={now} texts={texts} />;
};

const root = document.querySelector("#page");
const source = document.querySelector("#data")?.textContent;
const words = document.querySelector<HTMLLinkElement>("#texts")?.href;

if (root && source && words) {
    const built = JSON.parse(source) as Built;
    // A file for each language, so nobody loads the others.
    // eslint-disable-next-line jsdoc/check-tag-names -- Vite must leave this address as it is.
    const texts = (await import(/** @vite-ignore */ words)) as Texts;

    hydrate(built.data.view === "archive" ? <LiveArchive built={built} texts={texts} /> : <LiveStatus built={built} texts={texts} />, root);
}
