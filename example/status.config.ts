import { definePage, http } from "@anolilab/plainstatus";

export default definePage({
    id: "example",
    name: "Example",
    parts: [
        { check: http("https://example.com", { includes: "Example Domain" }), id: "site", name: "Website", problem: "The website does not open" },
        { check: http("https://api.example.com/health"), id: "api", name: "Interface for programs" },
    ],
    repository: "example/status",
    url: "https://status.example.com",
});
