/** What the build hands to the page. It is written into the HTML, so everything in it is public. */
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
    startsAt: string;
    title: string;
    /** Newest first. */
    updates: Update[];
}

export interface PagePart {
    about?: string;
    group?: string;
    id: string;
    name: string;
    problem?: string;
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
    language: Language;
    /** The product's own SVG. */
    logo?: string;
    name: string;
    parts: PagePart[];
    posts: Post[];
    timeZone: string;
    /** The page's own address, with a slash at its end. */
    url: string;
    view: "archive" | "now";
}

/** Planned work can stay open as an issue after its end. A problem is over when its issue is closed. */
export const isOver = ({ endsAt }: Post, now: number): boolean => endsAt !== null && Date.parse(endsAt) <= now;

export const minutesOf = ({ endsAt, startsAt }: Post, now: number): number =>
    Math.max(0, Math.round(((endsAt === null ? now : Date.parse(endsAt)) - Date.parse(startsAt)) / 60_000));
