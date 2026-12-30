import { describe, expect, it } from "vitest";

import { http } from "./config.ts";
import { watch } from "./watch.ts";

const NOW = Date.UTC(2026, 11, 30, 12);
const page = {
    authors: ["octocat"],
    checker: "https://checker.example",
    id: "example",
    name: "Example",
    parts: [{ check: http("https://example.com"), id: "site", name: "Website" }],
    repository: "example/status",
    url: "https://status.example.com",
};
const MINE = { body: "<!-- plainstatus-watch -->", number: 4, user: { type: "Bot" } };

const run = async (answers: (() => Response)[], issues: object[] = []) => {
    const calls: string[] = [];
    const waits: number[] = [];
    let asked = 0;
    const said = await watch(page, "token", {
        fetch: async (url, options) => {
            if (url === "https://checker.example/example.json") {
                const answer = answers[Math.min(asked, answers.length - 1)];

                asked += 1;

                if (!answer) {
                    throw new Error("no route to host");
                }

                return answer();
            }

            calls.push(`${options?.method ?? ""} ${new URL(url).pathname}`);

            return Response.json(options?.method === "GET" ? issues : {});
        },
        now: () => NOW,
        wait: async (ms) => {
            waits.push(ms);
        },
    });

    return { calls, said, waits };
};

const checked =
    (minutes: number): (() => Response) =>
    () =>
        Response.json({ checkedAt: new Date(NOW - minutes * 60_000).toISOString(), parts: [] });

const LIST = "GET /repos/example/status/issues";

describe("watch", () => {
    it("does nothing while the checks run", async () => {
        expect(await run([checked(1)])).toEqual({ calls: [LIST], said: "The checks run.", waits: [] });
    });

    it.each([
        ["the last check is old", [checked(16)], "The last check was at"],
        ["it answers an error", [() => new Response(null, { status: 503 })], "answers 503"],
        ["nothing answers", [], "does not answer"],
        ["it never checked", [() => Response.json({ checkedAt: null })], "has not checked anything yet"],
    ])("opens one issue when %s", async (_name, answers, said) => {
        const first = await run(answers);

        expect(first.calls).toEqual([LIST, "POST /repos/example/status/issues"]);
        expect(first.said).toContain(said);
        expect((await run(answers, [MINE])).calls).toEqual([LIST]);
    });

    it("asks three times before it believes that", async () => {
        const { calls, waits } = await run([() => new Response(null, { status: 503 }), checked(20), checked(1)]);

        expect(calls).toEqual([LIST]);
        expect(waits).toHaveLength(2);
    });

    it("closes its own issue when they run again, and nobody else's", async () => {
        expect((await run([checked(1)], [{ ...MINE, number: 3, user: { type: "User" } }, MINE])).calls).toEqual([LIST, "PATCH /repos/example/status/issues/4"]);
    });
});
