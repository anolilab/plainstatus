import { describe, expect, it } from "vitest";

import type { Reading } from "./config.ts";
import type { Planned } from "./planned.ts";
import { lastStartedBy, occurrenceAt } from "./planned.ts";
import type { Incident, PageState, Work } from "./rules.ts";
import { afterTelling, EMPTY_STATE, nextState, publicStatus, shouldTell } from "./rules.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 30, 12);
const at = (minute: number): number => START + minute * MINUTE;

const READINGS: Record<string, Reading | undefined> = { "-": undefined, d: "down", s: "slow", w: "works" };

/** One letter a minute for each part: `w`orks, `s`low, `d`own, `-` for a minute the checker itself failed. Returns every state on the way. */
const play = (rows: Record<string, string>, canPost = true, planned: Planned[] = [], canTell = false): PageState[] => {
    const states: PageState[] = [];
    const length = Math.max(...Object.values(rows).map((row) => row.length));

    for (let minute = 0; minute < length; minute++) {
        const readings = Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, READINGS[row[minute] ?? "-"]]));

        states.push(
            nextState(
                states.at(-1) ?? EMPTY_STATE,
                Object.keys(rows).map((id) => {
                    return { hidden: id.startsWith("hidden"), id };
                }),
                { canPost, canTell, now: at(minute), planned, readings },
            ),
        );
    }

    return states;
};

const partAfter = (row: string) => play({ site: row }).at(-1)?.parts[0];

describe("a part", () => {
    it.each([
        ["says nothing before three checks", "ww", "unknown"],
        ["works after three good checks", "www", "works"],
        ["does not change after two failed minutes", "wwwdd", "works"],
        ["is down after three in a row", "wwwddd", "down"],
        ["is not down when a good minute lies between", "wwwddwdd", "works"],
        ["stays down after two good minutes", "wwwdddww", "down"],
        ["works again after three", "wwwdddwww", "works"],
        ["is slow, not down, when it answers late", "wwwsss", "slow"],
        ["is slow when no minute was good and not all failed", "wwwdsd", "slow"],
        ["is slow when it answers again, but late", "wwwdddsss", "slow"],
        ["forgives one minute without a check", "wwwd-dd", "down"],
        ["starts to count again after a gap", "wwwdd----d", "works"],
        ["keeps its state while the checker fails", "wwwddd-----", "down"],
    ])("%s", (_name, row, state) => {
        expect(partAfter(row)?.state).toBe(state);
    });

    it("began to be down with the first of the three", () => {
        expect(partAfter("wwwddddd")?.since).toBe(at(3));
    });

    it("leaves the state when it leaves the configuration", () => {
        const before = play({ api: "www", site: "www" }).at(-1) ?? EMPTY_STATE;

        expect(nextState(before, [{ id: "site" }], { canPost: true, canTell: false, now: at(3), planned: [], readings: { site: "works" } })).toMatchObject({
            parts: [{ id: "site" }],
        });
    });
});

describe("an incident", () => {
    const incidentsOf = (rows: Record<string, string>, canPost = true): Incident[] => play(rows, canPost).flatMap(({ incidents }) => incidents);

    it("is one for several parts at once, from the first failure", () => {
        const incidents = incidentsOf({ api: "wwwwwddddd", site: "wwwddddwww" });

        expect(new Set(incidents.map(({ startedAt }) => startedAt))).toEqual(new Set([at(3)]));
        expect(incidents.at(-1)?.parts).toEqual(["site", "api"]);
    });

    it("ends with the last recovery, and stays only while its post is not finished", () => {
        const incidents = incidentsOf({ api: "wwwwwdddddddddddwww", site: "wwwddddwwwwwwwwwwww" });

        expect(incidents.at(-1)).toMatchObject({ endedAt: at(16), post: { state: "wanted" } });
        expect(play({ site: "wwwdddwww" }).at(-1)?.incidents).toEqual([]);
    });

    it.each([
        ["nine failed minutes", "wwwddddddddd", true, "none"],
        ["ten", "wwwdddddddddd", true, "wanted"],
        ["ten slow minutes", "wwwssssssssss", true, undefined],
        ["ten without a credential", "wwwdddddddddd", false, "none"],
    ])("after %s", (_name, site, canPost, post) => {
        expect(incidentsOf({ site }, canPost).at(-1)?.post.state).toBe(post);
    });

    it("is not over while a part of it answers, but late", () => {
        expect(play({ site: "wwwdddsss" }).at(-1)?.incidents).toMatchObject([{ endedAt: null }]);
        expect(play({ site: "wwwdddsss" }, true, [], true).at(-1)?.incidents).toMatchObject([{ endedAt: null }]);
        expect(play({ site: "wwwdddssswww" }, true, [], true).at(-1)?.incidents).toMatchObject([{ endedAt: at(9) }]);
    });

    it("ends when its part leaves the configuration, and not at its start", () => {
        const before = play({ api: "wwwwww", site: "wwwddd" }, true, [], true).at(-1) ?? EMPTY_STATE;
        const after = nextState(before, [{ id: "api" }], { canPost: true, canTell: true, now: at(6), planned: [], readings: { api: "works" } });

        expect(after.incidents).toMatchObject([{ endedAt: at(6), startedAt: at(3) }]);
    });

    it("of a hidden part is one of its own, that never gets a post", () => {
        const last = play({ hiddenJob: "wwwdddddddddddd", site: "wwwdddddddddddd" }, true, [], true).at(-1);

        // Both began in the same minute.
        expect(last?.incidents).toEqual([
            { endedAt: null, message: "wanted", parts: ["site"], post: { state: "wanted" }, startedAt: at(3) },
            { endedAt: null, isHidden: true, message: "wanted", parts: ["hiddenJob"], post: { state: "none" }, startedAt: at(3) },
        ]);
        expect(play({ hiddenJob: "wwwdddwww", site: "wwwdddddd" }, true, [], true).at(-1)?.incidents).toMatchObject([
            { endedAt: null, parts: ["site"] },
            { endedAt: at(6), parts: ["hiddenJob"] },
        ]);
    });

    it("waits for no message once the webhook is gone", () => {
        const before = play({ site: "wwwddd" }, false, [], true).at(-1) ?? EMPTY_STATE;
        const without = nextState(before, [{ id: "site" }], { canPost: false, canTell: false, now: at(6), planned: [], readings: { site: "down" } });

        expect(before.incidents).toMatchObject([{ message: "wanted" }]);
        expect(without.incidents).toMatchObject([{ message: "none" }]);
    });
});

describe("planned work", () => {
    const work = (from: number, to: number | null, parts: string[] = []): Planned[] => [
        { endsAt: to === null ? null : new Date(at(to)).toISOString(), parts, startsAt: new Date(at(from)).toISOString() },
    ];
    const statesOf = (state: PageState | undefined, minute: number) =>
        publicStatus([{ id: "site", name: "Website" }], state ?? EMPTY_STATE, at(minute)).parts.map((part) => part.state);

    it("is no outage, opens no post and spoils no day", () => {
        const last = play({ site: "wwwdddddddddddd" }, true, work(3, 20)).at(-1);

        expect(last).toMatchObject({ days: { site: [{ checked: 13, down: 0, slow: 0 }] }, incidents: [], parts: [{ state: "works" }] });
        expect(statesOf(last, 15)).toEqual(["planned"]);
    });

    it("turns into one when it takes longer than it said", () => {
        const last = play({ site: "wwwddddddddd" }, true, work(3, 6)).at(-1);

        expect(statesOf(last, 12)).toEqual(["down"]);
        expect(last?.parts[0]?.since).toBe(at(6));
    });

    it("covers only the parts it names, and before it starts nothing", () => {
        const last = play({ api: "wwwddd", site: "wwwddd" }, true, work(2, null, ["site"])).at(-1);

        expect(last?.parts.map(({ id, state }) => [id, state])).toEqual([
            ["api", "down"],
            ["site", "unknown"],
        ]);
        expect(statesOf(play({ site: "www" }, true, work(10, 20)).at(-1), 3)).toEqual(["works"]);
    });
});

describe("what the webhook hears about planned work", () => {
    const iso = (minute: number): string => new Date(at(minute)).toISOString();
    const work = (from: number, to: number | null, more: Partial<Planned> = {}): Planned => {
        return { endsAt: to === null ? null : iso(to), parts: ["site"], startsAt: iso(from), ...more };
    };
    const known = (entry: Planned, message: Work["message"], endedAt: number | null = null): Work => {
        return { ...entry, endedAt, message };
    };
    const after = (before: Work[], planned: Planned[], minute: number, canTellWork = true): Work[] =>
        nextState({ ...EMPTY_STATE, work: before }, [{ id: "site" }], {
            canPost: false,
            canTell: true,
            canTellWork,
            now: at(minute),
            planned,
            readings: {},
        }).work;
    const short = work(3, 20);
    const endless = work(3, null);
    const numbered = work(3, 20, { number: 7 });

    it.each([
        ["nothing before it starts", [], [short], 2, []],
        ["that it runs, once it does", [], [short], 3, [known(short, "wanted")]],
        ["of work that already ran when it began to ask", [], [endless], 500, [known(endless, "wanted")]],
        ["nothing new while it runs", [known(short, "sent")], [short], 5, [known(short, "sent")]],
        ["the end at the time it was given", [known(short, "sent")], [], 25, [known(short, "sent", at(20))]],
        ["the end now, when it was closed early", [known(short, "sent")], [], 10, [known(short, "sent", at(10))]],
        ["the end now, when it was put off while it ran", [known(numbered, "sent")], [work(900, 960, { number: 7 })], 10, [known(numbered, "sent", at(10))]],
        ["nothing more once the end went out", [known(short, "done", at(20))], [], 21, []],
        ["that it runs again, when it comes back after its end went out", [known(short, "done", at(20))], [work(3, 40)], 22, [known(work(3, 40), "wanted")]],
        ["the end now, when none was given", [known(endless, "sent")], [], 10, [known(endless, "sent", at(10))]],
        ["that end again until it went out", [known(short, "sent", at(20))], [], 40, [known(short, "sent", at(20))]],
        ["no end, when the end was moved on before it went out", [known(short, "sent", at(20))], [work(3, 40)], 21, [known(work(3, 40), "sent")]],
        ["nothing of work that was over before its start went out", [known(short, "wanted")], [], 25, []],
        [
            "one work, not two, when its start is corrected",
            [known(numbered, "sent")],
            [work(4, 20, { number: 7 })],
            5,
            [known(work(4, 20, { number: 7 }), "sent")],
        ],
        ["one work, not two, when a newer build adds its number", [known(short, "sent")], [numbered], 5, [known(numbered, "sent")]],
    ] as const)("is %s", (_name, before, planned, minute, expected) => {
        expect(after([...before], [...planned], minute)).toEqual(expected);
    });

    it("is kept as told, and as over once the end was", () => {
        expect(afterTelling(known(short, "wanted"))).toEqual(known(short, "sent"));
        expect(afterTelling(known(short, "sent", at(20)))).toEqual(known(short, "done", at(20)));
    });

    it("is nothing where nobody asked for it", () => {
        expect(after([known(short, "sent")], [short], 5, false)).toEqual([]);
    });
});

describe("planned work that repeats", () => {
    const weekly = (from: string, endsAt: string, every: "day" | "month" | "week" = "week") => {
        return { endsAt, parts: ["site"], repeats: { every, from, zone: "Europe/Berlin" }, startsAt: from };
    };
    // Saturdays at 06:00 in Berlin, a week before the clocks go forward.
    const saturdays = weekly("2027-03-20T05:00:00.000Z", "2027-03-20T06:00:00.000Z");

    it.each([
        ["the first time before it begins", saturdays, "2027-03-01T00:00:00Z", "2027-03-20T05:00:00.000Z"],
        ["the one that runs", saturdays, "2027-03-27T05:30:00Z", "2027-03-27T05:00:00.000Z"],
        ["the next one once that is over, at the same time on the clock", saturdays, "2027-03-27T06:00:00Z", "2027-04-03T04:00:00.000Z"],
        ["still the same time on the clock a year later", saturdays, "2028-03-18T00:00:00Z", "2028-03-18T05:00:00.000Z"],
        ["the next day", weekly("2027-01-02T01:00:00.000Z", "2027-01-02T02:00:00.000Z", "day"), "2027-01-05T03:00:00Z", "2027-01-06T01:00:00.000Z"],
        [
            "the same day next month",
            weekly("2027-01-15T01:00:00.000Z", "2027-01-15T02:00:00.000Z", "month"),
            "2027-06-20T00:00:00Z",
            "2027-07-15T00:00:00.000Z",
        ],
    ])("is %s", (_name, work, time, startsAt) => {
        expect(occurrenceAt(work, Date.parse(time)).startsAt).toBe(startsAt);
    });

    it("ends by the clock as well, in a night when the clocks change", () => {
        // Sundays from midnight to six in Berlin.
        const nights = weekly("2027-03-20T23:00:00.000Z", "2027-03-21T05:00:00.000Z");

        expect(occurrenceAt(nights, Date.parse("2027-03-28T00:00:00Z"))).toMatchObject({ endsAt: "2027-03-28T04:00:00.000Z" });
        expect(occurrenceAt(nights, Date.parse("2027-10-30T23:00:00Z"))).toMatchObject({ endsAt: "2027-10-31T05:00:00.000Z" });
        // Read from the run of such a night, the others still last as long by the clock.
        const short = weekly("2027-03-20T23:00:00.000Z", "2027-03-21T05:00:00.000Z");
        const changed = { ...short, endsAt: "2027-03-28T04:00:00.000Z", startsAt: "2027-03-27T23:00:00.000Z" };

        expect(occurrenceAt(changed, Date.parse("2027-04-04T00:00:00Z"))).toMatchObject({ endsAt: "2027-04-04T04:00:00.000Z" });
    });

    it("has a last time it started, but none before the first", () => {
        expect(lastStartedBy(saturdays, Date.parse("2027-04-01T00:00:00Z"))?.startsAt).toBe("2027-03-27T05:00:00.000Z");
        expect(lastStartedBy(saturdays, Date.parse("2027-03-19T00:00:00Z"))).toBeUndefined();
    });

    it("is no outage the second time either, and the webhook hears of each time", () => {
        const first = at(0);
        const series: Planned = {
            endsAt: new Date(first + 60 * MINUTE).toISOString(),
            number: 7,
            parts: ["site"],
            repeats: { every: "day", from: new Date(first).toISOString(), zone: "UTC" },
            startsAt: new Date(first).toISOString(),
        };
        const day = 24 * 60;
        let state = EMPTY_STATE;
        const heard: string[] = [];

        // Each time: as it starts, and after its end.
        for (const minute of [1, 61, 62, day + 1, day + 61]) {
            state = nextState(state, [{ id: "site" }], {
                canPost: false,
                canTell: true,
                canTellWork: true,
                now: at(minute),
                planned: [series],
                readings: { site: "down" },
            });
            expect(publicStatus([{ id: "site", name: "Website" }], state, at(minute)).state === "planned").toBe(minute % day < 60);
            state = {
                ...state,
                work: state.work.map((work) => {
                    if (!shouldTell(work)) {
                        return work;
                    }

                    heard.push(`${work.endedAt === null ? "runs" : "over"} ${work.startsAt.slice(8, 10)}`);

                    return afterTelling(work);
                }),
            };
        }

        expect(heard).toEqual(["runs 30", "over 30", "runs 31", "over 31"]);
    });
});

describe("the public answer", () => {
    const names = [{ id: "site", name: "Website" }];

    it("says unknown when the last check is older than ten minutes, or there was none", () => {
        const state = play({ site: "www" }).at(-1) ?? EMPTY_STATE;
        const stateAt = (minute: number): string | undefined => publicStatus(names, state, at(minute)).parts[0]?.state;

        expect(stateAt(12)).toBe("works");
        expect(stateAt(13)).toBe("unknown");
        expect(publicStatus(names, EMPTY_STATE, START)).toEqual({
            checkedAt: null,
            parts: [{ days: [], id: "site", name: "Website", since: null, state: "unknown" }],
            state: "unknown",
        });
    });

    it("does not show by its time that a hidden part was checked", () => {
        expect(play({ hiddenJob: "www", site: "---" }).at(-1)?.checkedAt).toBeNull();
        expect(play({ hiddenJob: "---", site: "www" }).at(-1)?.checkedAt).toBe(at(2));
    });

    it("keeps ninety days and forgets the rest", () => {
        let state: PageState = play({ site: "www" }).at(-1) ?? EMPTY_STATE;

        for (let day = 1; day <= 95; day++) {
            state = nextState(state, [{ id: "site" }], {
                canPost: true,
                canTell: false,
                now: START + day * 24 * 60 * MINUTE,
                planned: [],
                readings: { site: "works" },
            });
        }

        expect(state.days["site"]).toHaveLength(90);
        expect(state.days["site"]?.at(-1)?.day).toBe("2027-04-04");
    });
});
