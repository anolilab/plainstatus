/** What the build hands to the page. It is written into the HTML, so everything in it is public. */
import { MINUTE } from "./limits.ts";
import type { Repeats } from "./planned.ts";
import type { Language } from "./texts.ts";

export interface Update {
    at: string;
    text: string;
}

export interface Post {
    /** Null: still open, or the end of planned work is not known yet. */
    endsAt: string | null;
    kind: "planned" | "problem";
    number: number;
    /** Ids. Empty: not said. */
    parts: string[];
    /** Planned work that comes round again. `startsAt` and `endsAt` are of one time it runs. */
    repeats?: Repeats;
    startsAt: string;
    title: string;
    /** Newest first. */
    updates: Update[];
    /** How bad it is, when that is not simply a problem. A note is good to know while everything works. */
    weight?: "note" | "outage";
}

export interface PagePart {
    about?: string;
    group?: string;
    id: string;
    name: string;
    problem?: string;
}

/** What stands in the page, and again in `page.json` for a tab that stays open. */
export interface Built {
    builtAt: number;
    data: PageData;
}

export interface PageData {
    /** Where the checker answers. */
    answer: string;
    /** Where visitors tell what the checks do not see. */
    contact?: string;
    hasArchive: boolean;
    /** Whether the page names what it was made with. */
    hasCredit: boolean;
    home?: string;
    /** The brand's own sign for the tab, as a `data:` address. */
    icon?: string;
    /** The file that is shown where someone shares the page. */
    image?: string;
    language: Language;
    /** What a visitor may change it to, with its own. */
    languages?: Language[];
    links?: { text: string; url: string }[];
    /** The brand's SVG as it is, or another picture as a `data:` address. */
    logo?: string;
    logoHasName?: boolean;
    /** Only this one. */
    look?: "dark" | "light";
    name: string;
    parts: PagePart[];
    posts: Post[];
    /** The version of the brand's style, when it has one. */
    style?: string;
    timeZone: string;
    /** The page's own address, with a slash at its end. */
    url: string;
    view: "archive" | "now";
}

/** Planned work whose issue was closed before it began. */
export const isCalledOff = ({ endsAt, kind, startsAt }: Post): boolean => kind === "planned" && endsAt !== null && endsAt <= startsAt;

/** Something that does not work, and not only a note about it. */
export const isProblem = ({ kind, weight }: Post): boolean => kind === "problem" && weight !== "note";

/** Planned work can stay open as an issue after its end. A problem is over when its issue is closed. */
export const isOver = ({ endsAt }: Post, now: number): boolean => endsAt !== null && Date.parse(endsAt) <= now;

export const minutesOf = ({ endsAt, startsAt }: Post, now: number): number =>
    Math.max(0, Math.round(((endsAt === null ? now : Date.parse(endsAt)) - Date.parse(startsAt)) / MINUTE));
