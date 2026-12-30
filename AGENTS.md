# plainstatus

A status page that does not guess. `src/config.ts` is what a user writes, `src/rules.ts` decides, `src/checks.ts` asks, `src/posts.ts` writes issues,
`src/worker.ts` runs one minute.

## INVARIANTS

- **Never "down" when we do not know.** No result means no reading: nothing outside could be reached, a rate limit answered, a secret or binding is missing.
- **`rules.ts` is pure**: no clock, no network, no database. A new rule gets a row in its test table.
- **`/<page>.json` is public**: state words, times and minutes. Never an address, a status code or an error text. The same for posts.
- **The configuration never leaves the Worker**, and names secrets instead of holding them.
- **It closes only a post whose number it stored.** Before it opens one it looks for its own marker, written by a bot: GitHub's answer can get lost, and
  anyone can write an issue.
- **A run keeps its result within its minute**: five requests at a time, 22 seconds for all first tries and again for the second. A minute delivered twice
  counts once, and a run that hung until the next one began keeps nothing and posts nothing.
- **One row per page.** The free plan allows 100,000 written rows and 5 million read rows a day, and any visitor can ask for the JSON.
- **At most 50 calls to the outside a run** (`CALLS`): a new kind of call changes that sum.
- **No runtime dependencies.** Other products are not named in code, commits or docs.

## COMMANDS

`pnpm build` first (the example uses `dist`), then `pnpm lint`, `pnpm lint:types`, `pnpm test`, `pnpm example`.
