/** What a person writes in `status.config.ts`. It is checked when the Worker starts and never leaves it. */

import { isColor } from "./colors.ts";
import type { Language } from "./texts.ts";
import { TEXTS } from "./texts.ts";

/** What one minute's check found. */
export type Reading = "down" | "slow" | "works";

/** The name of a Worker secret. The value is never written into the configuration. */
export interface Secret {
    secret: string;
}

export interface RequestOptions {
    /** Status codes that count as an answer. Default: 200. A redirect is not followed: write the address it leads to. */
    accept?: number[];
    body?: string;
    headers?: Record<string, Secret | string>;
    /** Text the answer must contain. */
    includes?: string;
    method?: string;
    /** Reads the answer's JSON and says how the part is. */
    read?: (body: unknown) => Reading;
}

export type Check =
    | { kind: "custom"; run: (env: Record<string, unknown>, signal: AbortSignal) => Promise<Reading> }
    | { every: number; kind: "report"; token: Secret }
    | { kind: "http"; options: RequestOptions; url: string }
    | { host: string; kind: "tcp"; port: number }
    | { binding: string; kind: "worker"; options: RequestOptions; path: string };

export interface PartConfig {
    /** What belongs to it, in a few words people know: "Signing in, opening a chat, sending a message". */
    about?: string;
    check: Check;
    /** What a failed check means. "slow" for a part that still works without it, only worse. Default: "down". */
    failsAs?: "down" | "slow";
    /** Parts with the same group stand together under this name, where the first of them stands. */
    group?: string;

    /**
     * Checked, and you get the message, but it is not on the page, not in the JSON, in no post and has no badge. It needs a `webhook`. It is no secret:
     * who can read this file, in a public repository everyone, reads its name and address here.
     */
    hidden?: boolean;
    /** Keeps the history: do not change it later. */
    id: string;
    name: string;
    /** The title of a post that opens by itself. */
    problem?: string;
    /** Milliseconds after which an answer counts as slow. Default: 5000. */
    slowAfter?: number;
}

export const WEBHOOK_FORMATS = ["discord", "json", "slack", "text"] as const;

/** One message when something goes down, after three failed minutes, and one when it is over. */
export interface Webhook {
    /** What the other side reads. "text" is the bare message, "json" has every detail. */
    format: (typeof WEBHOOK_FORMATS)[number];
    /** Also one when planned work starts and one when it is over. Default: false. */
    planned?: boolean;
    /** The address is a secret: whoever knows it can write there. */
    url: Secret;
}

/** Where the posts come from. */
export interface PostsConfig {
    /** The GitHub accounts whose issues and comments are published. Anyone can write in a public repository, so nobody else's are. */
    authors: [string, ...string[]];
    /** `owner/name` of the repository whose issues are the posts. */
    repository: string;
}

/** A service your product stands on. It is asked only while one of your parts is in trouble, and what it says never changes how a part is. */
export interface Supplier {
    /** Their status page, for people. */
    home: string;
    name: string;
    /** The ids of the parts that need it. Default: all of them. */
    parts?: string[];
    /** Reads their JSON. Default: understands `{ status: { indicator } }`, which most of them offer, and the JSON of a page like this one. */
    read?: (body: unknown) => Reading;
    /** The same as JSON. */
    url: string;
}

/** As `#rrggbb`. What is left out is the page's own. */
export interface BrandColors {
    /** Links, and the ring around what the keyboard is on. One for both looks is enough: it is moved until it can be read on the other. */
    accent?: string;
    background?: string;
    text?: string;
}

/** Your look instead of ours. Files are named from where the configuration lies, such as "brand/logo.svg". */
export interface Brand {
    /** The line "Powered by plainstatus" at the bottom. Default: true. */
    credit?: boolean;
    dark?: BrandColors;
    /** A WOFF2 file with all weights in it (a variable font). */
    font?: string;
    /** For the browser's tab: an SVG or a square PNG. A dot on it says when something is wrong. */
    icon?: string;
    /** Shown where someone shares the page: a PNG or JPEG of 1200 by 630. */
    image?: string;
    light?: BrandColors;
    /** SVG, PNG, JPEG or WebP. An SVG with `currentColor` follows light and dark. */
    logo?: string;
    /** The logo says the name already, so it is not written beside it. */
    logoHasName?: boolean;
    /** The page has this look only. Default: both, as the visitor's device has it. */
    look?: "dark" | "light";
}

export interface Link {
    text: string;
    url: string;
}

export interface PageConfig {
    brand?: Brand;
    /** Where the checker runs, such as `https://example-status.you.workers.dev`. The page needs it, the checker does not. */
    checker?: string;
    /** An address or `mailto:` for people for whom something does not work although the page says it does. */
    contact?: string;
    /** The address of the product, for the link at the bottom. */
    home?: string;
    /** The checker answers `/<id>.json`. */
    id: string;
    /** Default: "en". */
    language?: Language;
    /** Which ones a visitor may change to. Default: all there are. An empty list takes the switch away. */
    languages?: Language[];
    /** More links at the bottom, such as your imprint and your privacy page. */
    links?: Link[];
    /** What the page is about: the name of your product. */
    name: string;
    parts: PartConfig[];
    /** Without it the checker checks and posts nothing. The page needs it. */
    posts?: PostsConfig;
    /** Services your product stands on. When one of them says that it has a problem, it stands under yours. */
    suppliers?: Supplier[];
    /** The clocks that planned work is written for, such as "Europe/Berlin". Visitors see their own. Default: "UTC". */
    timeZone?: string;
    /** The address of the page. Only it may read the checker's answer in a browser. */
    url: string;
    /** Tells you. Visitors have the feed. */
    webhook?: Webhook;
}

/** A public address. */
export const http = (url: string, options: RequestOptions = {}): Check => {
    return { kind: "http", options, url };
};

/**
 * Whether a port takes a connection, for what speaks no HTTP: a database, a mail server. Cloudflare lets no Worker connect to port 25, to private
 * addresses or to its own, which includes any site behind its proxy.
 */
export const tcp = (host: string, port: number): Check => {
    return { host, kind: "tcp", port };
};

/** A Worker without a public address, over a service binding. */
export const worker = (binding: string, path: string, options: RequestOptions = {}): Check => {
    return { binding, kind: "worker", options, path };
};

/**
 * Anything else a Worker can ask: a database, an index, a queue. An error counts as a failed check, but a binding the Worker does not have is our
 * mistake, and the part is unknown. Say what is bound for the types: `custom<{ DB: D1Database }>(async (env) => …)`.
 */
export const custom = <Env extends object = Record<string, unknown>>(run: (env: Env, signal: AbortSignal) => Promise<Reading>): Check => {
    // What is bound is written in `wrangler.jsonc`, which nothing here can read. `checks.ts` finds out when it is missing.
    return { kind: "custom", run: run as Extract<Check, { kind: "custom" }>["run"] };
};

/**
 * Nobody asks this part: it says itself that it ran, with `POST <checker>/<page>/<part>` and its token. After `every` minutes without a word it counts
 * as failed, so give a daily job a little more than a day. Until its first report it is unknown.
 */
export const report = ({ every, token }: { every: number; token: Secret }): Check => {
    return { every, kind: "report", token };
};

/** What the public may know of. */
export const shownParts = ({ parts }: Pick<PageConfig, "parts">): PartConfig[] => parts.filter(({ hidden }) => hidden !== true);

export const secret = (name: string): Secret => {
    return { secret: name };
};

const ID = /^[a-z][a-z0-9-]*$/u;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
/** A name or an IPv4 address, or an IPv6 address in brackets. */
const HOST = /^(?:[\w.-]+|\[[\da-f:.]+\])$/iu;
const SENSITIVE_HEADER = /authorization|cookie|key|secret|token/iu;

/** `/logo.svg`, `C:\\logo.svg` or `brand/../../logo.svg`. */
const OUTSIDE = /^(?:[/\\]|[a-z]:|(?:.*[/\\])?\.\.(?:[/\\]|$))/iu;

/** The files a brand names. They belong into the repository, or the page cannot be built there. */
export const brandPaths = ({ font, icon, image, logo }: Brand = {}): string[] => [font, icon, image, logo].filter((path) => path !== undefined);

const isWebAddress = (value: string): boolean => URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol);

const isSecret = (value: unknown): value is Secret => typeof (value as Partial<Secret> | undefined)?.secret === "string";

const problemsOfPort = ({ host, port }: Extract<Check, { kind: "tcp" }>): string[] => [
    ...(HOST.test(host) ? [] : [`"${host}" is not a host name. Write it without a scheme, and the port beside it`]),
    ...(Number.isSafeInteger(port) && port >= 1 && port <= 65_535 ? [] : [`${String(port)} is not a port`]),
    ...(port === 25 ? ["Cloudflare lets no Worker connect to port 25"] : []),
];

const problemsOfCheck = (check: Check): string[] => {
    if (check.kind === "custom") {
        return [];
    }

    if (check.kind === "report") {
        return [
            // One run of the checker can come late.
            ...(check.every >= 2 ? [] : ["every is in minutes, and at least 2"]),
            ...(isSecret(check.token) ? [] : ['the token is a secret. Write secret("NAME") and store it as a Worker secret']),
        ];
    }

    if (check.kind === "tcp") {
        return problemsOfPort(check);
    }

    const written = Object.entries(check.options.headers ?? {}).filter(([header, value]) => typeof value === "string" && SENSITIVE_HEADER.test(header));

    return [
        ...(check.kind === "http" && !isWebAddress(check.url) ? [`"${check.url}" is not a web address`] : []),
        ...written.map(([header]) => `the value of the header "${header}" looks like a secret. Write secret("NAME") and store it as a Worker secret`),
    ];
};

const isTimeZone = (value: string): boolean => {
    try {
        new Intl.DateTimeFormat("en", { timeZone: value }).format();

        return true;
    } catch {
        return false;
    }
};

const problemsOfWebhook = ({ format, url }: Webhook): string[] => [
    ...(WEBHOOK_FORMATS.includes(format) ? [] : [`the webhook's format "${format}" is none of ${WEBHOOK_FORMATS.join(", ")}`]),
    // Without types, as nothing checks them on the way to Cloudflare. The value is not repeated.
    ...(isSecret(url) ? [] : ['the webhook\'s address is a secret. Write secret("NAME") and store it as a Worker secret']),
];

const problemsOfPosts = ({ authors, repository }: PostsConfig): string[] => [
    ...(REPOSITORY.test(repository) ? [] : [`the repository "${repository}" is not written as owner/name`]),
    ...((authors as string[] | undefined)?.length ? [] : ["its posts have no authors, so none would be published"]),
];

const problemsOfBrand = (brand: Brand): string[] => [
    ...[brand.light, brand.dark]
        .flatMap((colors) => Object.values(colors ?? {}) as string[])
        .filter((color) => !isColor(color))
        .map((color) => `the brand's color "${color}" is not written as #rrggbb`),
    ...brandPaths(brand)
        .filter((path) => OUTSIDE.test(path))
        .map((path) => `the brand's file "${path}" must lie beside the configuration, or the page cannot be built on GitHub`),
    ...(brand.logoHasName && brand.logo === undefined ? ["the brand has logoHasName and no logo"] : []),
];

const isAddress = (value: string): boolean => isWebAddress(value) || value.startsWith("mailto:");

const problemsOf = ({
    brand,
    checker,
    contact,
    home,
    id,
    language = "en",
    languages = [],
    links = [],
    parts,
    posts,
    suppliers = [],
    timeZone = "UTC",
    url,
    webhook,
}: PageConfig): string[] => {
    const ids = parts.map((part) => part.id);
    const twice = new Set(ids.filter((entry, index) => ids.indexOf(entry) !== index));

    return [
        ...[id, ...ids].filter((entry) => !ID.test(entry)).map((entry) => `the id "${entry}" may hold small letters, digits and hyphens only`),
        ...[url, checker, home].filter((entry) => entry !== undefined && !isWebAddress(entry)).map((entry) => `"${String(entry)}" is not a web address`),
        ...(brand ? problemsOfBrand(brand) : []),
        ...links
            .filter(({ url: address }) => !isAddress(address))
            .map(({ text, url: address }) => `the link "${text}" leads to "${address}", which is no address`),
        ...(contact === undefined || isAddress(contact) ? [] : [`the contact "${contact}" is neither a web address nor mailto:`]),
        ...[language, ...languages]
            .filter((entry) => !Object.keys(TEXTS).includes(entry))
            .map((entry) => `there are no texts for the language "${entry}", only for ${Object.keys(TEXTS).join(", ")}`),
        ...(isTimeZone(timeZone) ? [] : [`"${timeZone}" is not a time zone`]),
        ...(posts ? problemsOfPosts(posts) : []),
        ...(webhook ? problemsOfWebhook(webhook) : []),
        ...(!posts && webhook?.planned ? ["its webhook asks about planned work, and it has no posts to plan it in"] : []),
        ...(shownParts({ parts }).length === 0 ? ["it has no parts to show"] : []),
        ...(webhook === undefined && parts.some(({ hidden }) => hidden) ? ["it has a hidden part and no webhook, so nobody would hear about it"] : []),
        ...(new Set(suppliers.map(({ name }) => name)).size < suppliers.length ? ["two suppliers have the same name"] : []),
        ...suppliers.flatMap(({ home: page, name, parts: needed = [], url: address }) => [
            ...[page, address].filter((entry) => !isWebAddress(entry)).map((entry) => `supplier "${name}": "${entry}" is not a web address`),
            ...needed.filter((entry) => !ids.includes(entry)).map((entry) => `supplier "${name}": no part has the id "${entry}"`),
        ]),
        ...[...twice].map((entry) => `two parts have the id "${entry}"`),
        ...parts.flatMap((part) => problemsOfCheck(part.check).map((problem) => `part "${part.id}": ${problem}`)),
    ];
};

/** Checks a page's configuration and throws one message that names everything that is wrong. */
export const definePage = (page: PageConfig): PageConfig => {
    const problems = problemsOf(page);

    if (problems.length > 0) {
        throw new Error(`The status page "${page.id}" cannot be used: ${problems.join("; ")}.`);
    }

    return page;
};

/** The configuration with everything filled in that may be left out. */
export interface ResolvedPage extends PageConfig {
    /** Where the checker answers for this page. */
    answer?: string;
    language: Language;
    timeZone: string;
    /** With a slash at its end. */
    url: string;
}

const withSlash = (address: string): string => (address.endsWith("/") ? address : `${address}/`);

/** The one place where defaults are filled in. It checks as well, for a configuration that was written without `definePage`. */
export const resolvePage = (page: PageConfig): ResolvedPage => {
    const { checker, id, language = "en", timeZone = "UTC", url } = definePage(page);

    return { ...page, answer: checker && new URL(`${id}.json`, withSlash(checker)).href, language, timeZone, url: withSlash(url) };
};
