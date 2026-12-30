import { definePage, http } from "@anolilab/plainstatus";

export default definePage({
    id: "{{id}}",
    name: "{{name}}",
    url: "{{url}}",

    // The checker's address. `npm run setup` writes it.
    checker: "https://{{id}}-status.your-subdomain.workers.dev",

    // The issues of this repository are the posts. Only what these accounts write is published.
    posts: { repository: "{{repository}}", authors: ["{{author}}"] },

    // The clocks that planned work is written for.
    timeZone: "{{timeZone}}",
    language: "{{language}}",

    // Your look. Files lie beside this one, such as in a folder "brand". `npm run preview` shows it on this computer.
    // brand: {
    //     logo: "brand/logo.svg", // or a PNG. With the name in it: logoHasName: true
    //     icon: "brand/icon.svg", // for the browser's tab
    //     light: { background: "#ffffff", text: "#111111", accent: "#0044cc" }, // and `dark`
    //     credit: false, // takes away "Powered by plainstatus"
    // },
    // links: [{ text: "Imprint", url: "https://example.com/imprint" }],

    parts: [
        // A redirect is not followed: write the address it leads to.
        { id: "site", name: "Website", problem: "The website does not open", check: http("{{site}}") },
        // One that reads your database says more than one that only answers:
        // { id: "account", name: "Sign-in and account", check: http("https://api.example.com/health") },
    ],
});
