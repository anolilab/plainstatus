# plainstatus

A status page that does not guess. `src/config.ts` is what a user writes, `src/rules.ts` decides, `src/checks.ts` asks, `src/posts.ts` writes issues,
`src/worker.ts` runs one minute. `src/issues.ts` turns issues into posts, `src/build.ts` and `src/cli.ts` write the page's files, and `ui/` is the
page: Preact, Tailwind, `say.ts` for the big sentence. `src/github.ts` is the one GitHub client, `src/marker.ts` the one format of the hidden lines in a
post, `src/limits.ts` holds what checker and page must agree on, `messages/` every word in every language, and `resolvePage` is the one place for defaults.

## INVARIANTS

- **Never "down" when we do not know.** No result means no reading: nothing outside could be reached, a rate limit answered, a secret or binding is missing, or it redirects.
- **The second try of a failed `http` check comes from another continent** (`src/elsewhere.ts`), and what it finds counts. Cloudflare failing to run it is
  not the part's fault: then the second try comes from here.
- **A minute runs in the Durable Object, never in the scheduled Worker** (`runElsewhere`). On the free plan that one has 10 milliseconds of computing time, and
  each `fetch` takes some of it, so 20 parts do not fit. When Cloudflare cannot run it there, it runs here: a minute that was begun is not begun again.
- **`rules.ts` is pure**: no clock, no network, no database. A new rule gets a row in its test table.
- **`/<page>.json` is public**: state words, times and minutes. Never an address, a status code or an error text. The same for posts.
- **`/<page>.json` is a promise** (README, "For your own programs"): add fields, never change or remove one. A test holds its shape.
- **The configuration never leaves the Worker**, and names secrets instead of holding them.
- **"Works again" means works**: a part that answers, but late, keeps its post open. A part that left the configuration did not recover.
- **A hidden part shows nowhere but in the configuration**, which lies in a public repository, and the README must say so. Its incident is one of its own (`isHidden`), so no post can name it. What leaves the checker or goes into
  the page takes its parts from `shownParts`.
- **A supplier explains and never decides.** It is asked only while a part everyone can see is in trouble, and is named only when it clearly says so itself.
- **A part that reports itself is unknown until its first word**, and when its token is missing here. `POST /<page>/<part>` answers a wrong token and a part
  that is not there in the same way.
- **It closes only a post whose number it stored.** Before it opens one it looks for its own marker, written by a bot: GitHub's answer can get lost, and
  anyone can write an issue.
- **A run keeps its result within its minute**: five requests at a time, 22 seconds for all first tries and again for the second. A minute delivered twice
  counts once, and a run that hung until the next one began keeps nothing and posts nothing.
- **One row per page**, and one for each part that reports itself. The free plan allows 100,000 written rows and 5 million read rows a day, and any visitor can ask for the JSON.
- **Only the named `authors` and the checker's own bot posts are published.** The repository is public. A post's text never becomes markup: `prose.tsx` knows
  links, bold and code, and nothing else.
- **A note never takes the big sentence, and is no "last problem"** (`isProblem`). An outage is red because a person says so.
- **Planned work is never guessed.** It silences the checks, so a time or a part nobody can read keeps it off the page, with a mistake that names it.
- **The page asks the checker and its own address, and says so in its content policy.** Never GitHub: that allows 60 calls an hour for a whole office.
- **An old "works" is never shown.** After ten minutes without a check the page says that it cannot check, also in the tab's title while it is hidden. An
  answer that got old here is asked for again first, and says nothing about the checker. "All else works" is said only when it is true (`joinParts`).
- **The first render in the browser equals the built HTML** (`builtAt`, the page's zone). The visitor's clock comes after.
- **Only the big sentence is read out when it changes** (`aria-live`). Minutes count beside it, and would be read each time.
- **A day with a problem is a button**, every other day answers to a pointer only: 90 stops a part would lock the keyboard in.
- **Nothing moves while someone reads.** The first answer decides whether a group starts open, after that only the visitor does. The bars of every row have
  the same width, so a day stands at the same place in each.
- **A brand cannot make the page hard to read.** `src/colors.ts` mixes every colour from two or three, and refuses a text or accent under a contrast of 4.5.
  The colours of the states stay ours: red means down on every page. With `credit: false` no word of ours is in the page.
- **File names without a hash**: a page that a browser kept must still find its style.
- **At most 50 calls to the outside a run** (`CALLS`): a new kind of call belongs in `A_PART` or `A_PAGE`. More parts mean less time for each, so a part
  must count as slow before its time is up.
- **The checker makes its own table**, and wrangler its own database. A new user must not have to.
- **`setup` can be run again at any time** (`src/setup.ts`): each step looks first whether it is done. It commits the files it knows, by name, and never
  `--all`: the repository is public, and a folder can hold a key. It asks before it pushes a commit that is not its own. Secrets are handed over as input,
  never as an argument. `src/terminal.ts` holds everything it does to the computer.
- **`template/` is what `init` writes**, and `pnpm example` uses it, so it cannot rot. `{{word}}` is a place to fill in, GitHub's `${{ … }}` is not. A file
  called `.gitignore` never gets into an npm package, so it is `gitignore` there.
- **`update` writes only what `init` copied** (`src/update.ts`): the workflows and the issue forms. All else in the folder is the owner's, so it only says what
  is missing. A change to `template/worker.ts` or `template/wrangler.jsonc` that old pages need too must be one it can tell them.
- **A secret is never logged**, a webhook's address included: `fetch` puts it into its errors. The log shows an error's message only, not what is inside.
- **Every word stands in `messages/<language>.json`**, never in the code. `pnpm texts` turns the files into functions (`src/paraglide`, not in Git), and
  so do `install`, `build` and `test`. A visitor can switch the language: what the owner wrote stays, and carries its own `lang` (`useOwnLanguage`). The page loads its own language only, so nothing in `ui/` but `server.tsx` may import `TEXTS`.
- **No runtime dependencies.** Other products are not named in code, commits or docs.

## COMMANDS

`pnpm build` first (the example and the browser tests use `dist`), then `pnpm lint`, `pnpm lint:types`, `pnpm test`, `pnpm example`, `pnpm test:browser`. `pnpm demo` serves
every state of the page on port 4321. After a change to the look, `pnpm pictures` draws the README's pictures again.

## RELEASES

As in the other repositories of anolilab: `semantic-release` with `@anolilab/semantic-release-preset`, on every push to `main`, once all other checks of
that commit are green (`.github/workflows/semantic-release.yml`, in the environment `release`; npm's trusted publisher knows both by their names). A known
hole in a package stops it, also in one we only build with: update that package, or raise it under `overrides` in `pnpm-workspace.yaml`. The title of a pull request becomes
the commit, and that decides: `fix:` is a patch, `feat:` a minor version, `feat!:` or `BREAKING CHANGE` a major one, everything else none. So a title is a
promise to whoever installs the package. The branches `alpha`, `beta` and `next` publish under their own name on npm, not as `latest`. Nobody writes the
version or `CHANGELOG.md` by hand. A trial on your computer needs `--repository-url`: without it semantic-release pushes to the address in `package.json`.
