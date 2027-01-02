<picture>
    <source media="(max-width: 543px)" srcset="docs/images/hero-narrow.svg" />
    <img src="docs/images/hero.svg" width="100%" alt="Up, down, or we don’t know. Below it the last ninety days as bars: one had a problem, and four were not checked." />
</picture>

# plainstatus

A status page that does not guess. It checks your product every minute, says in one sentence how it is, and says so when it does not know. It is free and runs in your own accounts.

[Set it up](#set-it-up) · [What to check](#what-to-check) · [The rules](#the-rules) · [Take part](#take-part)

> **Early.** The checker and the page work and are tested. The first page is live since 30 December 2026: [status.lanthari.de](https://status.lanthari.de/).

## One sentence first

People open a status page with one question. The answer stands on top, in words. Below it, each part has its last 90 days: tap one to see what was wrong and for how long.

<picture>
    <source media="(max-width: 543px)" srcset="docs/images/page-narrow.svg" />
    <img src="docs/images/page.svg" width="100%" alt="The page of an example product. It says: AI answers are slow, since 32 minutes, with what the team wrote about it and: All else works. Below it the parts, each with a row of days." />
</picture>

## It does not cry wolf

One failed check changes nothing. And when the checks themselves are in trouble, the page says “unknown”, never “down”: a rate limit, a missing secret or a checker without a network are not your outage.

<picture>
    <source media="(max-width: 543px)" srcset="docs/images/minutes-narrow.svg" />
    <img src="docs/images/minutes.svg" width="100%" alt="Three failed minutes in a row, each tried twice, before it says down. One failed minute: works. Three in a row: down. The checks themselves stopped: unknown." />
</picture>

## Posts are GitHub issues

Open an issue and it is on the page, also from your phone. A comment is an update, and closing it is the end. When something is down for ten minutes, a post opens by itself, and closes when it is over.

<picture>
    <source media="(max-width: 543px)" srcset="docs/images/issue-narrow.svg" />
    <img src="docs/images/issue.svg" width="100%" alt="On the left an issue with a comment: Letters are late. We found it, all of them are out by three. On the right the page: Letters are late, with the comment below it and: All else works." />
</picture>

## Set it up

You need [Node 24](https://nodejs.org), a Cloudflare account (the free plan is enough) and [GitHub's command line](https://cli.github.com), signed in.

```bash
npx @anolilab/plainstatus init
```

It asks two questions, and Enter is enough for the others. Then it puts everything online: the checker on Cloudflare, the page on GitHub Pages, and, with two clicks in your browser, a GitHub App that opens the posts. It asks before anything goes to GitHub. When a step goes wrong, repair it and run `npm run setup`: it goes on from there.

In its first minutes the page says that it has no result yet. Cloudflare can take a quarter of an hour to start a new schedule, and the checker believes nothing before three checks in a row.

<picture>
    <source media="(max-width: 543px)" srcset="docs/images/setup-narrow.svg" />
    <img src="docs/images/setup.svg" width="100%" alt="A terminal. The command asks for the name and the address of the product and who tells you about new versions, deploys the checker, creates the repository, installs the App, and says where the page is." />
</picture>

### New versions

`init` asks who tells you about them: Dependabot, which is built into GitHub, Renovate, or nobody. Once a week a pull request comes when there is something new. Merge it, and the page is built again. The checker follows if GitHub [deploys it for you](template/README.md#if-you-want), otherwise run `npm run deploy`.

Most of a new version is in the package, but the workflows and the issue forms were copied into your repository. This brings all of it up to date, also when nobody tells you:

```bash
npx @anolilab/plainstatus@latest update
```

It wants your own changes saved in Git first, so `git diff` shows what it did, and `git restore` takes it back. A newer version of an action stays, and a file you removed stays away. It never writes to `status.config.ts`, `worker.ts` and `wrangler.jsonc`: when one of the last two needs a line, it says which.

## Also in plainstatus

- **It checks what has no address:** a private Worker, a database, an index, anything a Worker can ask
- **Planned work is no outage:** announce it, and no alarm goes off while it lasts
- **A message to you** in Slack, Discord or anywhere else when something is down, and when it is over. Also when planned work starts and ends, if you ask
- **A guard:** GitHub looks once an hour whether the checks still run
- **Your own look:** logo, colours, font, icon and links, and not a word of ours
- **The page stays up** when your product and the checks do not, as it lives somewhere else
- Eight languages, and a visitor can switch, light and dark, an Atom feed, and an archive of everything that happened
- No cookies, no account, no server of ours, and nothing loaded from others

No response-time charts and no uptime percentages. If you need these, other projects do them well.

## What to check

`status.config.ts` holds everything. `npm run deploy` takes a change to the checker.

```ts
import { custom, definePage, http, secret, tcp, worker } from "@anolilab/plainstatus";

export default definePage({
    checker: "https://example-status.you.workers.dev", // where worker.ts runs
    id: "example",
    name: "Example",
    // `about` says what belongs to a part. Parts with the same `group` fold into one row.
    parts: [
        { check: http("https://example.com", { includes: "Welcome" }), id: "site", name: "Website", problem: "The website does not open" },
        { check: http("https://api.example.com/health", { headers: { authorization: secret("HEALTH_TOKEN") } }), id: "api", name: "API" },
        { about: "Pictures, PDF and tables.", check: worker("FILES", "/health"), group: "Files", id: "files", name: "Reading files" },
        // For what speaks no HTTP: does the port take a connection?
        { check: tcp("db.example.com", 5432), id: "database", name: "Database" },
        // Search still works without its index, only worse: so it is "slow", not "down".
        { check: custom<{ INDEX: Vectorize }>(async (env) => ((await env.INDEX.describe()) ? "works" : "down")), failsAs: "slow", id: "search", name: "Search" },
    ],
    // The issues of this repository are the posts. Nobody else's are published.
    posts: { authors: ["octocat"], repository: "example/status" },
    url: "https://status.example.com",
});
```

For `tcp`, Cloudflare does not say why a connection was refused: a closed port reads like an address it forbids (port 25, private ones, its own, which includes any site behind its proxy). So a refusal counts as down only where that host and port have taken a connection before, and until then the part is unknown.

An `http` check wants a 200 (`accept` for others) and follows no redirect: write the address it leads to. The configuration never leaves the Worker, and names secrets instead of holding them.

### A part that reports itself

For a job at night, or for something that sleeps to save money and must not be woken each minute. Nobody asks it: it says that it ran.

```ts
// `every` is in minutes: a little more than a day.
const backups: PartConfig = { check: report({ every: 1500, token: secret("BACKUP_TOKEN") }), id: "backup", name: "Backups" };
```

```bash
curl -X POST -H "Authorization: Bearer $BACKUP_TOKEN" https://example-status.you.workers.dev/example/backup
```

Without a word for that long it counts as failed. A body of `slow` or `down` says that it ran and went wrong. Until its first report it is unknown.

### A part that is not on the page

`hidden: true` on a part: it is checked, and your `webhook` tells you, but it is not on the page, not in the JSON, in no post and has no badge.

> It is out of the way, and **not a secret**. `status.config.ts` lies in your public repository, and whoever looks there reads its name and address.

### What the services you depend on say

When one of your parts is in trouble, the checker asks them too. If one says that it has a problem, a line below yours says so and leads there.

```ts
const suppliers: Supplier[] = [
    // Their page for people, the same as JSON, and the parts of yours that need it.
    { home: "https://status.supplier.example", name: "The mail provider", parts: ["mail"], url: "https://status.supplier.example/api/v2/status.json" },
];
```

It explains and never decides: your part is as your own check found it. It reads `{ "status": { "indicator": "minor" } }`, which many services offer, and the JSON of a page like this one. For anything else give it a `read`, as in `http`. One that does not answer said nothing.

### A message in your chat

Add `webhook` to the page, store the address with `npx wrangler secret put WEBHOOK_URL`, and deploy.

```ts
const webhook: Webhook = { format: "slack", url: secret("WEBHOOK_URL") };
```

The format is what the other side reads:

| Where it goes | `format` |
| --- | --- |
| Discord | `"discord"` |
| Slack, Mattermost, Google Chat, Webex | `"slack"` |
| Matrix, through a generic webhook of the hookshot bridge | `"slack"` |
| Zulip, through its Slack-compatible webhook | `"slack"` |
| Microsoft Teams, through a Workflows webhook | `"slack"`. Try it first: their guide shows this request, but speaks of cards elsewhere |
| ntfy | `"text"` |
| A program of your own | `"json"`: `text`, and beside it `page`, `url`, `parts`, `state`, `startedAt` and `endedAt` |

This follows what each of them documents, and not all were tried. You need not wait for an outage to see whether yours takes it. For `"slack"`:

```bash
curl -H "Content-Type: application/json" -d '{"text": "A test"}' "$WEBHOOK_URL"
```

### Your own look

The page can carry any brand. Nothing on it says plainstatus then, and nothing has to be written in CSS.

```ts
const brand: Brand = {
    credit: false, // no "Powered by plainstatus"
    font: "brand/font.woff2", // a variable font
    icon: "brand/icon.svg", // for the tab. A dot on it says when something is wrong
    image: "brand/share.png", // where someone shares the page, 1200 by 630
    light: { accent: "#0b5d5e", background: "#fbf6ec", text: "#1d2b2a" }, // and `dark`
    logo: "brand/logo.svg", // or PNG, JPEG, WebP
    logoHasName: true, // so the name is not written beside it
};
```

Everything may be left out. The other colours are mixed from your two or three, so that everybody can read them, and an accent for one look is moved until it fits the other. Colours nobody could read are refused, with one that would do.

```bash
npm run preview
```

shows the page on your computer in every state, with made-up results. Change something and load it again. `look: "light"` keeps the page in one look, and `links` puts your imprint and your privacy page at the bottom.

### For your own programs

`GET /<page>.svg` is a badge, `GET /<page>/<part>.svg` one for a single part, with its name on it, and `GET /<page>.json` everything the page knows:

```md
[![Status](https://example-status.you.workers.dev/example.svg)](https://status.example.com)
[![API](https://example-status.you.workers.dev/example/api.svg)](https://status.example.com)
```

```jsonc
{
    "checkedAt": "2027-01-03T06:00:00.000Z", // null: never
    "state": "slow", // the worst of the parts: "works", "planned", "unknown", "slow" or "down"
    "parts": [
        {
            "id": "site",
            "name": "Website",
            "state": "slow",
            "since": "2027-01-03T05:48:00.000Z", // null: unknown
            "days": [{ "day": "2027-01-03", "checked": 360, "down": 0, "slow": 12 }] // minutes, in UTC, at most 90 days
        }
    ],
    "suppliers": [{ "name": "The mail provider", "home": "https://status.supplier.example" }] // those that report a problem of their own now
}
```

This is a promise: fields may be added, but none is changed or taken away. Look at `checkedAt` as well, and take nothing for true that is older than ten minutes. Browsers may read the JSON from your page's address only, programs from anywhere.

<details>
<summary><strong>All settings of a page</strong></summary>

| Setting | What it does |
| --- | --- |
| `language` | `"en"`, `"de"`, `"es"`, `"fr"`, `"it"`, `"nl"`, `"pl"` or `"pt-BR"`. [Add yours](#add-a-language) |
| `languages` | Which ones a visitor may switch to, such as `["en", "de"]`. All of them if you say nothing, and `[]` takes the switch away. What you write yourself stays as you wrote it |
| `timeZone` | The clocks that planned work is written for, such as `"Europe/Berlin"`. Visitors see their own |
| `contact` | An address or `mailto:` for people for whom something does not work although the page says it does |
| `home` | A link to your product |
| `links` | More links at the bottom: `[{ text: "Imprint", url: "https://example.com/imprint" }]` |
| `webhook` | `{ format: "slack", url: secret("WEBHOOK_URL") }`, or `"discord"`, `"text"`, `"json"`. With `planned: true` it also hears when planned work starts and when it is over: `json` then says `"state": "planned"` and `"planned-over"` |
| `brand` | [Your own look](#your-own-look) |

A part has `slowAfter` as well: the milliseconds after which an answer is slow, five seconds if you say nothing.

</details>

<details>
<summary><strong>What you do on GitHub, and what the page shows</strong></summary>

| You do | The page shows |
| --- | --- |
| Open an issue | A problem, on top of the page |
| Comment on it | An update, newest first |
| Close it | It is over, with how long it took |
| Close it as “not planned” | Nothing: the post is taken back |
| Choose “How bad” in the form [Problem](template/.github/ISSUE_TEMPLATE/problem.yml) | An outage makes the page red, whatever the checks see. A note stands below the big sentence, which still says that all works |
| Use the form [Planned work](template/.github/ISSUE_TEMPLATE/planned.yml) | Work that is announced, then runs, then is over |

Only what the `authors` write is published. Links, `**bold**` and `` `code` `` are formatted, everything else stays text. Planned work with a time or a part nobody can read is left out, and the workflow fails, so GitHub tells you.

</details>

## The rules

| | |
| --- | --- |
| Down | Three failed minutes in a row, each tried twice: the second time from Europe or from America, in turn |
| Slow | It answered, but after more than five seconds, or says so itself (`read`) |
| Works again | Three good minutes in a row. Slow is not good |
| Unknown | No result for ten minutes: nothing outside could be reached, a rate limit or a redirect answered, or a secret or binding is missing |
| A post opens | Ten failed minutes in a row. Several parts at once make one post |
| A post closes | Only if it opened it itself. One you closed stays as you left it |

The checker answers `GET /example.json` with state words, times and minutes per day. Never an address, a status code or an error.

**Where it runs.** Each minute wakes a small part of the same Worker, a Durable Object, in Europe and in America in turn, and the second look comes from the other of the two. Only `http` checks get one, and only when the first try failed. The places are a wish that Cloudflare fulfils as well as it can.

**What it costs.** It is made for Cloudflare's free plan: up to 20 parts and three suppliers for one page, and any number of parts that report themselves. A scheduled Worker has 10 milliseconds of computing time there, and 20 parts need more. A Durable Object has 30 seconds, so the checks run in it. Keep the binding `ELSEWHERE` for that: without it the checks run in the Worker itself, which is enough for a few parts only. The plan also has 100,000 requests a day, for everything in your account, and an open page asks once a minute.

**For your privacy page.** The language a visitor picks is kept in their own browser and sent nowhere. The page asks your checker each minute and its own address for new posts. GitHub sees the visitor's address, as for every page it hosts.

## Take part

Ideas and mistakes are welcome as [issues](https://github.com/anolilab/plainstatus/issues). To work on it you need Node 24 and pnpm:

```bash
pnpm install
pnpm demo   # every state of the page, on http://localhost:4321
pnpm test
```

[AGENTS.md](AGENTS.md) holds the rules that must stay true, and [ROADMAP.md](ROADMAP.md) what comes next.

### Add a language

1. Copy [`messages/en.json`](messages/en.json) to `messages/sv.json` and translate the right side. Keep what stands in brackets: `{name}` is filled in later.
2. Add `"sv"` to `locales` in [`project.inlang/settings.json`](project.inlang/settings.json).
3. Run `pnpm test`. It names every text that is missing. `pnpm demo` shows the page.

Plurals are written like `{days, plural, one {# day ago} other {# days ago}}`, with as many forms as your language has. Dates, times and durations need no translation.

> Spanish, French, Italian, Dutch, Polish and Portuguese were written by a machine and not read by a native speaker yet. If a sentence sounds wrong to you, change it.

<details>
<summary><strong>Layout and checks</strong></summary>

| Path | What it is |
| --- | --- |
| `src` | The checker, the rules, the posts, the build and the command line |
| `ui` | The page: Preact and Tailwind |
| `messages` | Every word, one file for each language |
| `template` | What `init` writes |
| `docs/brand` | The source of the pictures on this page, drawn by `pnpm pictures` |

| Purpose | Command |
| --- | --- |
| Lint and types | `pnpm lint && pnpm lint:types` |
| Tests, with a real database | `pnpm test` |
| The page in a browser | `pnpm build && pnpm test:browser`, `ENGINE=firefox` or `webkit` for the others |
| What a new user gets, up to the deploy | `pnpm example` |

</details>

## License

plainstatus is open source under the [Apache License 2.0](LICENSE.md).

Made by [Anolilab](https://anolilab.com). You can support the work through [GitHub Sponsors](https://github.com/sponsors/prisis).
