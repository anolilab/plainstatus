# plainstatus

An honest status page, for free.

> **Early.** The checker and the page work and are tested, but nobody runs them yet and nothing is on npm.

- **It checks every minute**, on Cloudflare Workers.
- **It says "unknown" when it does not know.** Its own trouble never looks like yours. One failed check changes nothing: it tries again, and three
  minutes in a row must fail.
- **Posts are GitHub issues.** Write one from your phone. When something is down for ten minutes, one opens by itself, and closes when it is over.
- **It checks what has no address.** A private Worker, a database, an index: anything a Worker can ask.
- **The page lives somewhere else** than the checks (GitHub Pages), so it stays up when they do not. When the checks fall silent, it says so.
- **Planned work is no outage.** Announce it, and no alarm goes off while it lasts.

## Start

```bash
npx @anolilab/plainstatus init my-status
```

It asks five questions and writes everything: the configuration, the Worker, the workflows, the issue forms, and a README with the next steps. You need a
Cloudflare account (the free plan) and a public GitHub repository.

## Write down what to check

```ts
// status.config.ts
import { custom, definePage, http, secret, worker } from "@anolilab/plainstatus";

export default definePage({
    checker: "https://example-status.you.workers.dev", // where worker.ts runs
    contact: "mailto:help@example.com", // "Something does not work for you? Tell us."
    id: "example",
    language: "en", // or "de"
    name: "Example",
    // `about` says what belongs to a part. Parts with the same `group` fold into one row.
    parts: [
        { check: http("https://example.com", { includes: "Welcome" }), id: "site", name: "Website", problem: "The website does not open" },
        { check: http("https://api.example.com/health", { headers: { authorization: secret("HEALTH_TOKEN") } }), id: "api", name: "API" },
        { about: "Pictures, PDF and tables.", check: worker("FILES", "/health"), group: "Files", id: "files", name: "Reading files" },
        // Search still works without its index, only worse: so it is "slow", not "down".
        { check: custom<{ INDEX: Vectorize }>(async (env) => ((await env.INDEX.describe()) ? "works" : "down")), failsAs: "slow", id: "search", name: "Search" },
    ],
    // The issues of this repository are the posts. Nobody else's are published.
    posts: { authors: ["octocat"], repository: "example/status" },
    timeZone: "Europe/Berlin", // for the times of planned work
    url: "https://status.example.com",
});
```

Every check wants a 200 (`accept` for others) and follows no redirect: write the address it leads to. `init` does that for the first one.

It answers `GET /example.json`: state words, times and minutes per day. Never an address, a status code or an error.

## The page

`npx plainstatus build` reads the issues and writes a folder of plain files: the page, an archive, an Atom feed and what is planned. The
[workflow](template/.github/workflows/page.yml) does it on every change of an issue and publishes the folder on GitHub Pages.

- The posts are in the HTML, so the page says something before any script runs. The script (17 KB) then asks your checker each minute, and
  its own address every five whether there is a new post. Nobody else.
- Tap, point at or tab to a day to see what was wrong and for how long, with a link to the post.
- No cookies, nothing from other servers. GitHub sees the visitor's address, as for every page it hosts: say so in your privacy page.
- At the bottom it says "Powered by plainstatus". `credit: false` takes that away.
- See every state on your computer: `pnpm demo`.

## Posts

| You do | The page shows |
| --- | --- |
| Open an issue | A problem, on top of the page |
| Comment on it | An update, newest first |
| Close it | It is over, with how long it took |
| Close it as "not planned" | Nothing: the post is taken back |
| Use the form [Planned work](template/.github/ISSUE_TEMPLATE/planned.yml) | Work that is announced, then runs, then is over |

Links, `**bold**` and `` `code` `` are formatted, everything else stays text. Planned work with a time or a part nobody can read is left out,
and the workflow fails, so GitHub tells you.

## The rules

| | |
| --- | --- |
| Down | three failed minutes in a row, each tried twice |
| Slow | it answered, but after more than five seconds (`slowAfter`), or says so itself (`read`) |
| Works again | three good minutes in a row. Slow is not good |
| Unknown | no result for ten minutes: nothing outside could be reached, a rate limit or a redirect answered, or a secret or binding is missing |
| A post opens | ten failed minutes in a row. Several parts at once make one post |
| A post closes | only if it opened it itself. One you closed stays as you left it |

## Posts that open by themselves

Create a GitHub App with *Issues: read and write* and nothing else, and install it on the page's repository only. Then set two Worker secrets:
`GITHUB_APP_ID`, and `GITHUB_PRIVATE_KEY` with the key file as GitHub gives it. The README that `init` writes has a link to the form, filled in. Without the
App it checks and posts nothing.

## It tells you

```text
webhook: { format: "slack", url: secret("WEBHOOK_URL") }, // or "discord", "text", "json"
```

One message when something is down, after three failed minutes, and one when it is over.

**And when the checks themselves stop?** Once an hour a GitHub workflow looks whether they still run, and opens an issue for you when they do not. It is
not on the page.

## What it costs

It is made for Cloudflare's free plan: up to 20 parts for one page, limited by the 50 outside calls and the minute a run may take. Whether a run also stays within the 10
milliseconds of computing time is **not measured yet**, and is the first thing on the [roadmap](ROADMAP.md).

## What it will not do

No accounts, no server of ours, no response-time charts, no uptime percentages. If you need these, other projects do them well.

## License

[Apache-2.0](LICENSE.md)
