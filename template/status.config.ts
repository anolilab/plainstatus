import { definePage, http } from "@anolilab/plainstatus";

export default definePage({
    id: "{{id}}",
    name: "{{name}}",
    url: "{{url}}",

    // The checker's address. `npm run deploy` tells you.
    checker: "https://{{id}}-status.YOUR-SUBDOMAIN.workers.dev",

    // The issues of this repository are the posts. Only what these accounts write is published.
    posts: { repository: "{{repository}}", authors: ["{{author}}"] },

    // The clocks that planned work is written for.
    timeZone: "{{timeZone}}",
    language: "{{language}}",

    parts: [
        // A redirect is not followed: write the address it leads to.
        { id: "site", name: "Website", problem: "The website does not open", check: http("{{site}}") },
        // One that reads your database says more than one that only answers:
        // { id: "account", name: "Sign-in and account", check: http("https://api.example.com/health") },
    ],
});
