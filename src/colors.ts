/** Makes a whole look out of two or three colours. Everybody must be able to read it, so what is mixed is as strong as it has to be. */

type Rgb = [number, number, number];

export interface Look {
    accent?: string;
    background: string;
    text: string;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;

/** What small text needs (WCAG AA), and what a line needs that says where something is. */
export const READABLE = 4.5;
const VISIBLE = 3;

export const isColor = (value: string): boolean => HEX.test(value);

const parse = (color: string): Rgb => {
    const digits = color.length === 4 ? [...color.slice(1)].map((digit) => digit + digit).join("") : color.slice(1);

    return [0, 2, 4].map((start) => Number.parseInt(digits.slice(start, start + 2), 16)) as Rgb;
};

const write = (rgb: Rgb): string => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

const lightOf = (color: string): number => {
    const [red, green, blue] = parse(color).map((part) => {
        const share = part / 255;

        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    }) as Rgb;

    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/** From 1, the same, to 21, black on white. */
export const contrastOf = (one: string, other: string): number => {
    const [dark = 0, light = 0] = [lightOf(one), lightOf(other)].toSorted((a, b) => a - b);

    return (light + 0.05) / (dark + 0.05);
};

const mix = (from: string, to: string, share: number): string => {
    const [start, end] = [parse(from), parse(to)];

    return write(start.map((part, index) => part + ((end[index] ?? part) - part) * share) as Rgb);
};

/** Goes from one colour towards another until it stands out enough against the background. */
export const towards = (from: string, to: string, background: string, contrast: number): string => {
    for (let step = 0; step < 100; step++) {
        const color = mix(from, to, step / 100);

        if (contrastOf(color, background) >= contrast) {
            return color;
        }
    }

    return to;
};

/** What the states look like on our own background. On another one they move towards the text until they can be read. */
const STATES = {
    dark: { bad: "#ff877f", "bad-fill": "#ff877f", ok: "#34d399", warn: "#fbbf24", "warn-fill": "#f29520" },
    light: { bad: "#c20011", "bad-fill": "#c20011", ok: "#047857", warn: "#a34a00", "warn-fill": "#e88100" },
};

/** Every colour of the page, by the names in `ui/styles.css`. */
export const paletteOf = ({ accent, background, text }: Look): Record<string, string> => {
    const states = contrastOf(background, "#000000") > contrastOf(background, "#ffffff") ? STATES.light : STATES.dark;
    const soft = towards(background, text, background, 1.12);
    const between = (contrast: number): string => towards(background, text, background, contrast);

    return {
        accent: accent ?? text,
        bar: between(2.1),
        edge: between(VISIBLE),
        ink: text,
        line: between(1.25),
        page: background,
        quiet: between(READABLE + 1),
        // Text stands on it as well. Where there is no room for a shade, there is none.
        step: contrastOf(text, soft) >= READABLE ? soft : background,
        ...Object.fromEntries(Object.entries(states).map(([name, color]) => [name, towards(color, text, background, name.endsWith("-fill") ? 2.4 : READABLE)])),
    };
};
