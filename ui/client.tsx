/** Runs in the visitor's browser: asks the checker each minute, and never anyone else. */
import "./styles.css";

import { hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";

import type { PageData } from "../src/page.ts";
import type { PublicStatus } from "../src/rules.ts";
import { TEXTS } from "../src/texts.ts";
import { createClock } from "./clock.ts";
import { dotFor } from "./dot.ts";
import { Page } from "./page.tsx";
import type { Answer } from "./say.ts";
import { freshen, say } from "./say.ts";

const EVERY = 60_000;
const RETRY_AFTER = 3000;
const TIMEOUT = 10_000;

const ask = async (address: string): Promise<PublicStatus> => {
    const response = await fetch(address, { cache: "no-cache", signal: AbortSignal.timeout(TIMEOUT) });

    if (!response.ok) {
        throw new Error("no answer");
    }

    return (await response.json()) as PublicStatus;
};

const Live = ({ builtAt, data }: { builtAt: number; data: PageData }) => {
    const [answer, setAnswer] = useState<Answer>("asking");
    // The first picture is the one that was built. Then the visitor's own clock takes over.
    const [now, setNow] = useState(builtAt);
    const [zone, setZone] = useState(data.timeZone);

    useEffect(() => {
        const refresh = async (triesLeft: number): Promise<void> => {
            try {
                setAnswer(await ask(data.answer));
            } catch {
                if (triesLeft > 0) {
                    setTimeout(async () => {
                        await refresh(triesLeft - 1);
                    }, RETRY_AFTER);
                } else {
                    // What was heard before stays until it is too old (`freshen`).
                    const nothing = navigator.onLine ? "silent" : "offline";

                    setAnswer((before) => (typeof before === "object" ? before : nothing));
                }
            }

            setNow(Date.now());
        };
        const look = async (): Promise<void> => {
            if (!document.hidden) {
                await refresh(1);
            }
        };

        setZone(new Intl.DateTimeFormat().resolvedOptions().timeZone);
        setNow(Date.now());

        if (data.view === "archive") {
            return undefined;
        }

        look();

        const timer = setInterval(look, EVERY);

        document.addEventListener("visibilitychange", look);
        addEventListener("online", look);

        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", look);
            removeEventListener("online", look);
        };
    }, [data]);

    const clock = createClock(data.language, zone, now);
    const fresh = freshen(answer, now);

    useEffect(() => {
        if (fresh === "asking" || data.view !== "now") {
            return;
        }

        const { title, tone } = say(data, fresh, clock, now);

        document.title = `${title} ${data.name} ${TEXTS[data.language].status}`;
        document.querySelector("link[rel=icon]")?.setAttribute("href", dotFor(tone));
    });

    return <Page answer={fresh} clock={clock} data={data} now={now} />;
};

const root = document.querySelector("#page");
const source = document.querySelector("#data")?.textContent;

if (root && source) {
    const { builtAt, data } = JSON.parse(source) as { builtAt: number; data: PageData };

    hydrate(<Live builtAt={builtAt} data={data} />, root);
}
