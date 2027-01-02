# {{name}}: status

The page is at {{url}}. Its posts are the [issues](https://github.com/{{repository}}/issues) of this repository, and `status.config.ts` says what is
checked. Made with [plainstatus](https://github.com/anolilab/plainstatus).

## Every day

| You do | The page shows |
| --- | --- |
| Open an issue | A problem |
| Comment on it | An update |
| Close it | It is over |
| Close it as "not planned" | Nothing: the post is taken back |
| Choose "How bad" in "Problem" | An outage is red. A note stands below, while all works |
| Open "Planned work" | It is announced, and no alarm goes off while it lasts |

Press "Watch" on this repository, so GitHub tells you when something opens, also on your phone.

## Put it online

```bash
npm install
npm run setup
```

It deploys the checker to Cloudflare, puts this folder on GitHub, switches the page on, and makes the App that opens posts by itself. It asks before
anything is public, and looks at each step whether it is done: when something goes wrong, repair it and run it again.

In its first minutes the page says that it has no result yet: Cloudflare can take a quarter of an hour to start a new schedule, and the checker believes
nothing before three checks in a row.

It needs [Node 24](https://nodejs.org), a Cloudflare account, and [GitHub's command line](https://cli.github.com), signed in with `gh auth login`.

<details>
<summary>By hand, without GitHub's command line</summary>

1. **The checker.** `npm run deploy` says its address in the last lines. Write it into `status.config.ts` as `checker`.
2. **The page.** Put this folder into the public repository `{{repository}}`. There, under Settings, Pages, choose "GitHub Actions" as the source, and your
   own domain if you have one. Then run "Page" under Actions.
3. **Posts that open by themselves.** Create a GitHub App. The form is filled in, so only press the button: [if this repository is yours]({{appLink}}),
   or [if it belongs to an organization]({{organizationAppLink}}). Create a private key there, install the App on this repository only, then:

   ```bash
   npx wrangler secret put GITHUB_APP_ID
   npx wrangler secret put GITHUB_PRIVATE_KEY < the-downloaded-key.pem
   ```

</details>

**Your own domain** needs one entry in your DNS: a `CNAME` to `{{owner}}.github.io`, without a proxy in front of it. The page must not depend on what it
reports on.

## New versions

The page and the checker come as one package, `@anolilab/plainstatus`. When you chose Dependabot or Renovate, a pull request comes once a week if there is
something new: merge it, and the page is built again. The checker is deployed too if GitHub does that for you (see below), otherwise run `npm run deploy`.
Renovate needs [its App](https://github.com/apps/renovate) on this repository.

The workflows and the issue forms in `.github` are copies. `npm run update` brings them up to date too, and the package with them. Look at it with `git diff`,
then `npm run deploy`, commit and push.

## If you want

- **Your own look.** Fill in `brand` in `status.config.ts` and run `npm run preview`: it shows the page on this computer, in every state. Your files go into
  this repository, or the page cannot be built.
- **A message to you.** Add `webhook: { format: "slack", url: secret("WEBHOOK_URL") }` to `status.config.ts` ("discord", "text" and "json" work too), run
  `npx wrangler secret put WEBHOOK_URL`, then `npm run deploy`. With `planned: true` in it you also hear when planned work starts and when it is over.
- **Deploys by GitHub.** Store a Cloudflare token (template "Edit Cloudflare Workers", and "D1: Edit") as the repository secret `CLOUDFLARE_API_TOKEN`.
  "Checker" then deploys each change. Without it, run `npm run deploy` after you change the checks.
