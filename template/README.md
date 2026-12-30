# {{name}}: status

The page is at {{url}}. Its posts are the [issues](https://github.com/{{repository}}/issues) of this repository, and `status.config.ts` says what is
checked. Made with [plainstatus](https://github.com/anolilab/plainstatus).

## Set it up

1. **The checker.** It runs on Cloudflare, in the free plan.

   ```bash
   npm install
   npx wrangler login
   npm run deploy
   ```

   The last line says its address. Write it into `status.config.ts` as `checker`.

2. **The page.** Put this folder into the public repository `{{repository}}`. There, under Settings, Pages, choose "GitHub Actions" as the source, and
   your own domain if you have one. In your DNS it is a `CNAME` to `{{owner}}.github.io`, without a proxy in front of it: the page must not depend on
   what it reports on.

3. **See it.** Under Actions, run "Page". Then open {{url}}.

## If you want

- **Posts that open by themselves.** Create a GitHub App. The form is filled in, so only press the button: [if this repository is
  yours]({{appLink}}), or [if it belongs to an organization]({{organizationAppLink}}). Create a private key there, install the App on this repository
  only, then:

  ```bash
  npx wrangler secret put GITHUB_APP_ID
  npx wrangler secret put GITHUB_PRIVATE_KEY < the-downloaded-key.pem
  ```

- **A message to you.** Add `webhook: { format: "slack", url: secret("WEBHOOK_URL") }` to `status.config.ts` ("discord", "text" and "json" work too), run
  `npx wrangler secret put WEBHOOK_URL`, and deploy.

- **Deploys by GitHub.** Store a Cloudflare token (template "Edit Cloudflare Workers", and "D1: Edit") as the repository secret `CLOUDFLARE_API_TOKEN`.
  "Checker" then deploys each change.

- **Press "Watch" on this repository**, so GitHub tells you when something opens, also on your phone.

## Every day

| You do | The page shows |
| --- | --- |
| Open an issue | A problem |
| Comment on it | An update |
| Close it | It is over |
| Close it as "not planned" | Nothing: the post is taken back |
| Open "Planned work" | It is announced, and no alarm goes off while it lasts |
