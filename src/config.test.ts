import { describe, expect, it } from "vitest";

import type { PageConfig } from "./config.ts";
import { definePage, http, resolvePage, secret } from "./config.ts";
import { createChecker } from "./worker.ts";

const page: PageConfig = {
    id: "example",
    name: "Example",
    parts: [{ check: http("https://example.com"), id: "site", name: "Website" }],
    url: "https://status.example.com",
};
const parts = (count: number): PageConfig["parts"] =>
    Array.from({ length: count }, (_, index) => {
        return { check: http("https://example.com"), id: `p${String(index)}`, name: "Part" };
    });

describe("the configuration", () => {
    it("names everything that is wrong at once", () => {
        expect(() =>
            definePage({
                ...page,
                parts: [...page.parts, { check: http("example.com"), id: "site", name: "Again" }],
                posts: { authors: [] as unknown as [string], repository: "status" },
                timeZone: "Berlin",
                url: "status",
            }),
        ).toThrow(
            'The status page "example" cannot be used: "status" is not a web address; "Berlin" is not a time zone; the repository "status" is not written as owner/name; its posts have no authors, so none would be published; two parts have the id "site"; part "site": "example.com" is not a web address.',
        );
    });

    it("refuses a secret that is written down, and does not repeat it", () => {
        const withHeader = (value: ReturnType<typeof secret> | string) => () =>
            definePage({ ...page, parts: [{ check: http("https://example.com", { headers: { Authorization: value } }), id: "site", name: "Website" }] });

        expect(withHeader("Bearer 123")).toThrow('looks like a secret. Write secret("NAME")');
        expect(withHeader("Bearer 123")).not.toThrow("123");
        expect(withHeader(secret("SITE_TOKEN"))).not.toThrow();
    });

    it("refuses a webhook it cannot use, and does not repeat its address", () => {
        // What a configuration without a type check can hold.
        const withWebhook = (webhook: object) => () => definePage({ ...page, webhook: webhook as PageConfig["webhook"] });

        expect(withWebhook({ format: "teams", url: secret("WEBHOOK_URL") })).toThrow('"teams" is none of discord, json, slack, text');
        expect(withWebhook({ format: "slack", url: "https://chat.example/123" })).toThrow("the webhook's address is a secret");
        expect(withWebhook({ format: "slack", url: "https://chat.example/123" })).not.toThrow("123");
        expect(withWebhook({ format: "slack", url: secret("WEBHOOK_URL") })).not.toThrow();
    });

    it("fills in what may be left out, for one that was written without definePage as well", () => {
        expect(resolvePage({ ...page, checker: "https://checker.example" })).toMatchObject({
            answer: "https://checker.example/example.json",
            language: "en",
            timeZone: "UTC",
            url: "https://status.example.com/",
        });
        expect(() => createChecker([{ ...page, url: "status" }])).toThrow("not a web address");
    });

    it("refuses more parts than a run on the free plan can ask", () => {
        expect(() => createChecker([{ ...page, parts: parts(20) }])).not.toThrow();
        expect(() => createChecker([{ ...page, parts: parts(22) }])).toThrow("too many for one checker");
        expect(() => createChecker([page, page])).toThrow("same id");
    });

    it("refuses a part that would be down before it is slow", () => {
        const [first, ...others] = parts(21);

        expect(() => createChecker([{ ...page, parts: parts(21) }])).toThrow('21 parts leave each 4400 milliseconds to answer. Give "p0" a smaller slowAfter');
        expect(() => createChecker([{ ...page, parts: [first, ...others].flatMap((part) => (part ? [{ ...part, slowAfter: 3000 }] : [])) }])).not.toThrow();
        expect(() =>
            createChecker([
                {
                    ...page,
                    parts: page.parts.map((part) => {
                        return { ...part, slowAfter: 10_000 };
                    }),
                },
            ]),
        ).toThrow('Give "site"');
    });
});
