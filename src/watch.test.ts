import { describe, expect, it } from "vitest";

import { watch } from "./watch.ts";

const NOW = Date.UTC(2026, 11, 30, 12);
const page = { answer: "https://checker.example/example.json", posts: { authors: ["octocat"] as [string], repository: "example/status" } };

interface Sent {
    body?: string;
    method: string;
    path: string;
}

const run = async (answers: (() => Response)[], issues: object[] = []) => {
    const sent: Sent[] = [];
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

            const { pathname, searchParams } = new URL(url);
            const method = options.method ?? "GET";

            sent.push({ method, path: pathname, ...(typeof options.body === "string" && (JSON.parse(options.body) as object)) });

            // As GitHub does: a hundred at a time.
            const from = (Number(searchParams.get("page")) - 1) * 100;

            return Response.json(method === "GET" ? issues.slice(from, from + 100) : {});
        },
        now: () => NOW,
        wait: async (ms) => {
            waits.push(ms);
        },
    });

    return { calls: sent.map(({ method, path }) => `${method} ${path}`), said, sent, waits };
};

const checked =
    (minutes: number): (() => Response) =>
    () =>
        Response.json({ checkedAt: new Date(NOW - minutes * 60_000).toISOString(), parts: [] });

const LIST = "GET /repos/example/status/issues";

describe("watch", () => {
    it("does nothing while the checks run", async () => {
        expect(await run([checked(1)])).toMatchObject({ calls: [LIST], said: "The checks run.", waits: [] });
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

        // What it wrote is what it must know again, also behind a hundred issues of others.
        const mine = { body: first.sent[1]?.body, number: 4, user: { type: "Bot" } };
        const others = Array.from({ length: 100 }, (_, index) => {
            return { body: "", number: 100 + index, user: { type: "User" } };
        });

        expect((await run(answers, [mine])).calls).toEqual([LIST]);
        expect((await run(answers, [...others, mine])).calls).toEqual([LIST, LIST]);
        expect((await run([checked(1)], [mine])).calls).toEqual([LIST, "PATCH /repos/example/status/issues/4"]);
    });

    it("asks three times before it believes that", async () => {
        const { calls, waits } = await run([() => new Response(null, { status: 503 }), checked(20), checked(1)]);

        expect(calls).toEqual([LIST]);
        expect(waits).toHaveLength(2);
    });

    it("closes its own issue when they run again, and nobody else's", async () => {
        const body = "<!-- plainstatus-watch -->";
        const { calls } = await run(
            [checked(1)],
            [
                { body, number: 3, user: { type: "User" } },
                { body, number: 4, user: { type: "Bot" } },
            ],
        );

        expect(calls).toEqual([LIST, "PATCH /repos/example/status/issues/4"]);
    });
});
