# Roadmap

In this order. A thing is done when it has a test and a sentence in the README.

## Before the first version

1. **Measure the free plan**: 6 and 20 parts on a new account for a day.
2. **The page**: static, light and dark, for a phone and a screen reader. Posts, 90 days, an Atom feed. Only the owner's and the App's words are published.
3. **Planned work**: announced before it begins, and no alarm and no post for the parts it names while it lasts. Today such a time would count as an outage.
4. **Who watches the checker**: a job outside Cloudflare that opens an issue when the checker falls silent.
5. **A message to you**: one webhook for chat apps. Today only GitHub tells you.
6. **Texts in your language**: the page's words and the automatic posts. Both are English only.
7. **`init` and `deploy`**: from nothing to a page in 15 minutes.

## After it

- **Parts that report themselves**: a job says "I ran". For what must not be asked each minute, such as something that sleeps to save money.
- **A second look from another place** before a part is called down. All checks come from one place today.
- **A badge**, and a promise that the JSON does not change.
- **How bad it is**, on a post: a hint, a problem, an outage.
- **What the services you depend on say**, as an explanation under a problem. Never as a state.
- **Hidden parts**: checked and reported to you, not shown.

## Not planned

Accounts and sign-in, an admin area, a hosted service, response-time charts, uptime percentages, e-mail to visitors, pages behind a password, ping, checks of
certificates (a Worker cannot read them; an expired one shows as a failed check).
