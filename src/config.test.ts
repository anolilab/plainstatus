import { describe, expect, it } from "vitest";

import type { PageConfig, Secret } from "./config.ts";
import { definePage, http, report, resolvePage, secret, tcp } from "./config.ts";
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

    it("refuses a hidden part nobody would hear about, and a page without a part to show", () => {
        const [site] = page.parts;
        const webhook = { format: "text" as const, url: secret("WEBHOOK_URL") };
        const hidden = { check: http("https://example.com"), hidden: true, id: "job", name: "Job" };

        expect(() => definePage({ ...page, parts: [...page.parts, hidden] })).toThrow("a hidden part and no webhook");
        expect(() => definePage({ ...page, parts: [hidden], webhook })).toThrow("no parts to show");
        expect(() => definePage({ ...page, parts: site ? [site, hidden] : [], webhook })).not.toThrow();
    });

    it("refuses a webhook that asks about planned work where there are no posts to plan it in", () => {
        const webhook = { format: "text" as const, planned: true, url: secret("WEBHOOK_URL") };

        expect(() => definePage({ ...page, posts: undefined, webhook })).toThrow("it has no posts to plan it in");
        expect(() => definePage({ ...page, posts: { authors: ["octocat"], repository: "owner/status" }, webhook })).not.toThrow();
    });

    it("refuses a port that cannot be asked", () => {
        const withPort = (host: string, port: number) => () => definePage({ ...page, parts: [{ check: tcp(host, port), id: "db", name: "Database" }] });

        expect(withPort("db.example.com", 5432)).not.toThrow();
        expect(withPort("[2001:db8::1]", 5432)).not.toThrow();
        expect(withPort("tcp://db.example.com", 5432)).toThrow('"tcp://db.example.com" is not a host name');
        expect(withPort("db.example.com:5432", 5432)).toThrow("is not a host name");
        expect(withPort("db.example.com", 70_000)).toThrow("70000 is not a port");
        expect(withPort("mail.example.com", 25)).toThrow("port 25");
    });

    it("refuses a report without a secret or in less time than a run may be late, and asks nobody for one", () => {
        const withReport = (every: number, token: object) => () =>
            definePage({ ...page, parts: [{ check: report({ every, token: token as Secret }), id: "job", name: "Job" }] });

        expect(withReport(60, { token: "123" })).toThrow("the token is a secret");
        expect(withReport(1, secret("JOB_TOKEN"))).toThrow("at least 2");
        expect(withReport(60, secret("JOB_TOKEN"))).not.toThrow();
        expect(() =>
            createChecker([
                {
                    ...page,
                    parts: parts(60).map((part) => {
                        return { ...part, check: report({ every: 60, token: secret("JOB_TOKEN") }) };
                    }),
                },
            ]),
        ).not.toThrow();
    });

    it("refuses a supplier that cannot be asked, or is for a part that is not there", () => {
        const supplier = { home: "https://supplier.example", name: "Supplier", url: "https://supplier.example/status.json" };

        expect(() => definePage({ ...page, suppliers: [{ ...supplier, parts: ["mail"], url: "status.json" }] })).toThrow(
            'supplier "Supplier": "status.json" is not a web address; supplier "Supplier": no part has the id "mail"',
        );
        expect(() => definePage({ ...page, suppliers: [{ ...supplier, parts: ["site"] }] })).not.toThrow();
        expect(() => definePage({ ...page, suppliers: [supplier, supplier] })).toThrow("two suppliers have the same name");
        expect(() =>
            createChecker([
                {
                    ...page,
                    parts: parts(20),
                    suppliers: ["a", "b", "c", "d"].map((name) => {
                        return { ...supplier, name };
                    }),
                },
            ]),
        ).toThrow("too many for one checker");
    });

    it("refuses a language to switch to that has no texts", () => {
        expect(() => definePage({ ...page, languages: ["de", "xx" as "de"] })).toThrow('no texts for the language "xx"');
        expect(() => definePage({ ...page, languages: [] })).not.toThrow();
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
