/** Runs in the visitor's browser: asks the checker each minute, and its own address now and then whether there is a new post. Never anyone else. */
import "./styles.css";

import { hydrate } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import type { Built } from "../src/page.ts";
import type { PublicStatus } from "../src/rules.ts";
import type { Language, Texts } from "../src/texts.ts";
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
const useVisitor = ({ builtAt, data }: Built, language: Language): { clock: Clock; now: number; setNow: (now: number) => void } => {
    const [now, setNow] = useState(builtAt);
    const [zone, setZone] = useState(data.timeZone);

    useEffect(() => {
        setZone(new Intl.DateTimeFormat().resolvedOptions().timeZone);
        setNow(Date.now());
    }, []);

    return { clock: createClock(language, zone, now), now, setNow };
};

/** `own` is the address of the file with the page's own words. */
interface Live {
    built: Built;
    own: string;
    texts: Texts;
}

interface Words {
    language: Language;
    texts: Texts;
}

const KEPT = "plainstatus-language";

/** Kept in the visitor's own browser, and sent nowhere. It can be switched off there, and then the choice lasts as long as the page. */
const recall = (): string | null => {
    try {
        return localStorage.getItem(KEPT);
    } catch {
        return null;
    }
};
const keep = (language: Language): void => {
    try {
        localStorage.setItem(KEPT, language);
    } catch {
        // It is asked for again on the next page.
    }
};

/** A file for each language beside the page's own, so nobody loads one that is not read. */
const loadTexts = async (own: string, language: Language): Promise<Texts> => {
    // Beside its own, and of the same version.
    const address = new URL(`${language}.js${new URL(own).search}`, own);

    // eslint-disable-next-line jsdoc/check-tag-names -- Vite must leave this address as it is.
    return (await import(/** @vite-ignore */ address.href)) as Texts;
};

/** The page is built in its own language. Who chose another one before gets it as soon as the script runs. */
const useWords = ({ data }: Built, texts: Texts, own: string): Words & { choose?: (language: Language) => void } => {
    const [words, setWords] = useState<Words>({ language: data.language, texts });
    const [isReady, setIsReady] = useState(false);
    const wanted = useRef<Language>(data.language);

    const choose = async (language: Language): Promise<void> => {
        wanted.current = language;

        try {
            const chosen = await loadTexts(own, language);

            // A slow file of an earlier choice must not win.
            if (wanted.current === language) {
                setWords({ language, texts: chosen });
                document.documentElement.lang = language;
                keep(language);
            }
        } catch {
            // Without a network everything stays as it is.
        }
    };

    useEffect(() => {
        const kept = data.languages?.find((language) => language === recall());

        setIsReady(true);

        if (kept !== undefined && kept !== data.language) {
            choose(kept);
        }
    }, []);

    return { ...words, choose: isReady ? choose : undefined };
};

/** The style was loaded with the page and stays. A new logo could not be seen on the old colours, so both wait for the next visit. */
const withLookOf = ({ data: { icon, logo, logoHasName, look, style } }: Built, { builtAt, data }: Built): Built => {
    return { builtAt, data: { ...data, icon, logo, logoHasName, look, style } };
};

const LiveArchive = ({ built, own, texts: ownTexts }: Live) => {
    const words = useWords(built, ownTexts, own);
    const { clock, now } = useVisitor(built, words.language);
    const { data } = built;

    useEffect(() => {
        document.title = `${words.texts.archive_title()} · ${data.name} ${words.texts.status()}`;
    }, [words.language]);

    return <ArchivePage {...words} clock={clock} data={data} now={now} />;
};

const LiveStatus = ({ built, own, texts: ownTexts }: Live) => {
    const words = useWords(built, ownTexts, own);
    const [{ data }, setBuilt] = useState(built);
    const [answer, setAnswer] = useState<Answer>("asking");
    const heardAt = useRef(0);
    const { clock, now, setNow } = useVisitor(built, words.language);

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

        const { title, tone } = say(fresh, { ...words, clock, data, now });

        document.title = `${title} ${data.name} ${words.texts.status()}`;
        document.querySelector("link[rel=icon]")?.setAttribute("href", signFor(tone, data.icon));
    });

    return <StatusPage answer={fresh} {...words} clock={clock} data={data} now={now} />;
};

const root = document.querySelector("#page");
const source = document.querySelector("#data")?.textContent;
const words = document.querySelector<HTMLLinkElement>("#texts")?.href;

if (root && source && words) {
    const built = JSON.parse(source) as Built;
    const texts = await loadTexts(words, built.data.language);
    const live = { built, own: words, texts };

    hydrate(built.data.view === "archive" ? <LiveArchive {...live} /> : <LiveStatus {...live} />, root);
}
