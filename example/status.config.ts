import { definePage, http } from "@anolilab/plainstatus";

export default definePage({
    authors: ["octocat"],
    checker: "https://example-status.example.workers.dev",
    home: "https://example.com",
    id: "example",
    logo: "./logo.svg",
    name: "Example",
    parts: [
        { check: http("https://example.com", { includes: "Example Domain" }), id: "site", name: "Website", problem: "The website does not open" },
        { check: http("https://api.example.com/health"), id: "api", name: "Interface for programs" },
    ],
    repository: "example/status",
    timeZone: "Europe/Berlin",
    url: "https://status.example.com",
});
