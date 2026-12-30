import { describe, expect, it } from "vitest";

import type { PageConfig } from "./config.ts";
import { definePage, http, secret } from "./config.ts";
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
                repository: "status",
                timeZone: "Berlin",
                url: "status",
            }),
        ).toThrow(
            'The status page "example" cannot be used: "status" is not a web address; it has a repository but no authors, so no post would be published; "Berlin" is not a time zone; the repository "status" is not written as owner/name; two parts have the id "site"; part "site": "example.com" is not a web address.',
        );
    });

    it("refuses a secret that is written down, and does not repeat it", () => {
        const withHeader = (value: ReturnType<typeof secret> | string) => () =>
            definePage({ ...page, parts: [{ check: http("https://example.com", { headers: { Authorization: value } }), id: "site", name: "Website" }] });

        expect(withHeader("Bearer 123")).toThrow('looks like a secret. Write secret("NAME")');
        expect(withHeader("Bearer 123")).not.toThrow("123");
        expect(withHeader(secret("SITE_TOKEN"))).not.toThrow();
    });

    it("refuses more parts than a run on the free plan can ask", () => {
        expect(() => createChecker([{ ...page, parts: parts(22) }])).not.toThrow();
        expect(() => createChecker([{ ...page, parts: parts(23) }])).toThrow("too many for one checker");
        expect(() => createChecker([page, page])).toThrow("same id");
    });
});
