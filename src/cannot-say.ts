/** Our mistake, or something else that says nothing about the part: it is then unknown, never down. The owner reads why in the Worker's log. */
export class CannotSay extends Error {
    /** `unclear`: something came, but says nothing about the part. `unasked`: we lack what we need to ask. */
    public readonly answer: "unasked" | "unclear";

    public constructor(answer: "unasked" | "unclear", message: string) {
        super(message);
        this.answer = answer;
    }
}
