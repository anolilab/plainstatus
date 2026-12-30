# plainstatus

An honest status page, for free.

> **Early.** The checker works and is tested. The page itself is not built yet, and nothing is on npm. Do not rely on it.

- **It checks every minute**, on Cloudflare Workers.
- **It says "unknown" when it does not know.** Its own trouble never looks like yours. One failed check changes nothing: it tries again, and three
  minutes in a row must fail.
- **Posts are GitHub issues.** Write one from your phone. When something is down for ten minutes, one opens by itself, and closes when it is over.
- **It checks what has no address.** A private Worker, a database, an index: anything a Worker can ask.
- **The page will live somewhere else** than the checks (GitHub Pages), so it stays up when they do not.

## Write down what to check

```ts
// status.config.ts
import { custom, definePage, http, secret, worker } from "@anolilab/plainstatus";

export default definePage({
    id: "example",
    name: "Example",
    parts: [
        { check: http("https://example.com", { includes: "Welcome" }), id: "site", name: "Website", problem: "The website does not open" },
        { check: http("https://api.example.com/health", { headers: { authorization: secret("HEALTH_TOKEN") } }), id: "api", name: "API" },
        { check: worker("FILES", "/health"), id: "files", name: "Reading files" },
        // Search still works without its index, only worse: so it is "slow", not "down".
        { check: custom(async (env) => ((await env.INDEX.describe()) ? "works" : "down")), failsAs: "slow", id: "search", name: "Search" },
    ],
    repository: "example/status", // its issues are the posts
    url: "https://status.example.com",
});
```

```ts
// worker.ts
import { createChecker } from "@anolilab/plainstatus/worker";

import page from "./status.config";

export default createChecker([page]); // one checker can serve several pages
```

The Worker needs a D1 database named `DB` with the table in [`migrations`](migrations), and a schedule of one minute. [`example`](example) has both.

It answers `GET /example.json`: state words, times and minutes per day. Never an address, a status code or an error.

## The rules

| | |
| --- | --- |
| Down | three failed minutes in a row, each tried twice |
| Slow | it answered, but after more than five seconds (`slowAfter`), or says so itself (`read`) |
| Works again | three good minutes in a row |
| Unknown | no result for ten minutes: nothing outside could be reached, a rate limit answered, or a secret or binding is missing |
| A post opens | ten failed minutes in a row. Several parts at once make one post |
| A post closes | only if it opened it itself. One you closed stays as you left it |

## Posts that open by themselves

Create a GitHub App with *Issues: read and write* and nothing else, and install it on the page's repository only. Then set two Worker secrets:
`GITHUB_APP_ID`, and `GITHUB_PRIVATE_KEY` with the key file as GitHub gives it. Without them it checks and posts nothing.

## What it costs

It is made for Cloudflare's free plan: up to 22 parts for one page, limited by the 50 outside calls a run may make. Whether a run also stays within the 10
milliseconds of computing time is **not measured yet**, and is the first thing on the [roadmap](ROADMAP.md).

## What it will not do

No accounts, no server of ours, no response-time charts, no uptime percentages. If you need these, other projects do them well.

## License

[Apache-2.0](LICENSE.md)
