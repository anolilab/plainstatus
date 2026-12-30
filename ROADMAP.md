# Roadmap

In this order. A thing is done when it has a test and a sentence in the README.

## Next

1. **A first real page**, on GitHub Pages, set up with the published package.
2. **Watch the free plan** for a day, with 20 parts at Cloudflare. With two parts, the scheduled Worker takes 0.4 of its 10 milliseconds there, 0.8 at most.
   The checks take 5 milliseconds, and the Durable Object they run in has 30 seconds. On a laptop, 20 parts take about 12 milliseconds.
3. **Native readers** for the languages a machine translated: Spanish, French, Italian, Dutch, Polish and Portuguese.

What the first real pages teach comes after that.

## Not planned

Accounts and sign-in, an admin area, a hosted service, response-time charts, uptime percentages, e-mail to visitors, pages behind a password, ping, checks of
certificates (a Worker cannot read them; an expired one shows as a failed check).
