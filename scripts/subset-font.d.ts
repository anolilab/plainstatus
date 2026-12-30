declare module "subset-font" {
    /** The font with only the letters of `text` in it. */
    export default function subsetFont(font: Buffer, text: string, options: { targetFormat: "woff2" }): Promise<Buffer>;
}
