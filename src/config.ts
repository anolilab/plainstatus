/** What a person writes in `status.config.ts`. It is checked when the Worker starts and never leaves it. */

/** What one minute's check found. */
export type Reading = "down" | "slow" | "works";

/** The name of a Worker secret. The value is never written into the configuration. */
export interface Secret {
    secret: string;
}

export interface RequestOptions {
    /** Status codes that count as an answer. Default: 200. */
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
    | { kind: "http"; options: RequestOptions; url: string }
    | { binding: string; kind: "worker"; options: RequestOptions; path: string };

export interface PartConfig {
    check: Check;
    /** What a failed check means. "slow" for a part that still works without it, only worse. Default: "down". */
    failsAs?: "down" | "slow";
    /** Keeps the history: do not change it later. */
    id: string;
    name: string;
    /** The title of a post that opens by itself. */
    problem?: string;
    /** Milliseconds after which an answer counts as slow. Default: 5000. */
    slowAfter?: number;
}

export interface PageConfig {
    /** The checker answers `/<id>.json`. */
    id: string;
    /** What the page is about: the name of your product. */
    name: string;
    parts: PartConfig[];
    /** `owner/name` of the repository whose issues are the posts. Without it, or without the GitHub App, nothing is posted. */
    repository?: string;
    /** The address of the page. Only it may read the checker's answer in a browser. */
    url: string;
}

/** A public address. */
export const http = (url: string, options: RequestOptions = {}): Check => {
    return { kind: "http", options, url };
};

/** A Worker without a public address, over a service binding. */
export const worker = (binding: string, path: string, options: RequestOptions = {}): Check => {
    return { binding, kind: "worker", options, path };
};

/** Anything else a Worker can ask: a database, an index, a queue. An error counts as a failed check. */
export const custom = (run: Extract<Check, { kind: "custom" }>["run"]): Check => {
    return { kind: "custom", run };
};

export const secret = (name: string): Secret => {
    return { secret: name };
};

const ID = /^[a-z][a-z0-9-]*$/u;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
const SENSITIVE_HEADER = /authorization|cookie|key|secret|token/iu;

const isWebAddress = (value: string): boolean => URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol);

const problemsOfCheck = (check: Check): string[] => {
    if (check.kind === "custom") {
        return [];
    }

    const written = Object.entries(check.options.headers ?? {}).filter(([header, value]) => typeof value === "string" && SENSITIVE_HEADER.test(header));

    return [
        ...(check.kind === "http" && !isWebAddress(check.url) ? [`"${check.url}" is not a web address`] : []),
        ...written.map(([header]) => `the value of the header "${header}" looks like a secret. Write secret("NAME") and store it as a Worker secret`),
    ];
};

const problemsOf = ({ id, parts, repository, url }: PageConfig): string[] => {
    const ids = parts.map((part) => part.id);
    const twice = new Set(ids.filter((entry, index) => ids.indexOf(entry) !== index));

    return [
        ...[id, ...ids].filter((entry) => !ID.test(entry)).map((entry) => `the id "${entry}" may hold small letters, digits and hyphens only`),
        ...(isWebAddress(url) ? [] : [`"${url}" is not a web address`]),
        ...(repository === undefined || REPOSITORY.test(repository) ? [] : [`the repository "${repository}" is not written as owner/name`]),
        ...(parts.length === 0 ? ["it has no parts"] : []),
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
