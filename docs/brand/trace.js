// The browser's half of `pnpm pictures`: it reads what `pictures.html` is made of, once the browser has laid it out.

const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

// Any CSS colour as `#rrggbb`, or nothing when it cannot be seen.
const hex = (colour) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 1, 1);

    const [red, green, blue, alpha] = paint.getImageData(0, 0, 1, 1).data;

    return alpha === 0 ? undefined : `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
};

const pixels = (value) => Number(value.replace("px", ""));

// A corner as round as it is drawn: never more than half the box.
const radiusOf = (style, { height, width }) => Math.min(pixels(style.borderRadius), height / 2, width / 2);

const boxesOf = (element, style, at) => {
    const place = at(element.getBoundingClientRect());
    const box = { ...place, kind: "box", radius: radiusOf(style, place) };
    const { height, width, x, y } = box;
    const [top, right, bottom, left] = ["Top", "Right", "Bottom", "Left"].map((side) => pixels(style[`border${side}Width`]));
    const fill = hex(style.backgroundColor);
    const boxes = fill === undefined ? [] : [{ ...box, fill }];

    if (top && right && bottom && left) {
        return [
            ...boxes,
            { ...box, fill: hex(style.borderTopColor), height: height - top, kind: "outline", width: width - left, x: x + left / 2, y: y + top / 2 },
        ];
    }

    const lines = [
        { fill: hex(style.borderTopColor), height: top, width, x, y },
        { fill: hex(style.borderRightColor), height, width: right, x: x + width - right, y },
        { fill: hex(style.borderBottomColor), height: bottom, width, x, y: y + height - bottom },
        { fill: hex(style.borderLeftColor), height, width: left, x, y },
    ];

    return [
        ...boxes,
        ...lines
            .filter((line) => line.height && line.width)
            .map((line) => {
                return { ...line, kind: "box", radius: 0 };
            }),
    ];
};

// The lines a text is broken into. A character starts a new one when it stands lower than the one before.
const linesOf = (text, style, at) => {
    paint.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

    const ascent = paint.measureText("x").fontBoundingBoxAscent;
    const lines = [];

    for (let index = 0; index < text.length; index += 1) {
        const range = document.createRange();

        range.setStart(text, index);
        range.setEnd(text, index + 1);

        const [place] = range.getClientRects();

        if (place && place.width > 0) {
            const { x, y } = at(place);
            const last = lines.at(-1);

            if (last && Math.abs(last.top - y) < 1) {
                last.text += text.data[index];
            } else {
                lines.push({ text: text.data[index], top: y, x });
            }
        }
    }

    return lines
        .filter((line) => line.text.trim() !== "")
        .map(({ text: words, top, x }) => {
            return {
                fill: hex(style.color),
                font: style.fontFamily.split(",", 1)[0].replaceAll('"', ""),
                kind: "text",
                size: pixels(style.fontSize),
                spacing: pixels(style.letterSpacing) || 0,
                text: words.trimEnd(),
                weight: style.fontWeight,
                x,
                y: top + ascent,
            };
        });
};

// The boxes, texts and photos of a section in the order they are painted, measured from its corner.
// eslint-disable-next-line unicorn/no-global-object-property-assignment -- `pnpm pictures` calls it.
globalThis.trace = (section) => {
    const corner = section.getBoundingClientRect();
    const at = ({ height, width, x, y }) => {
        return { height, width, x: x - corner.x, y: y - corner.y };
    };

    const shapesOf = (element) => {
        const style = getComputedStyle(element);

        if (style.display === "none") {
            return [];
        }

        if (element.tagName === "IMG") {
            const place = at(element.getBoundingClientRect());

            return [{ ...place, kind: "photo", radius: radiusOf(style, place) }];
        }

        return [
            ...boxesOf(element, style, at),
            ...[...element.childNodes].flatMap((child) => {
                if (child instanceof Text) {
                    return linesOf(child, style, at);
                }

                return child instanceof Element ? shapesOf(child) : [];
            }),
        ];
    };

    return { height: corner.height, shapes: shapesOf(section), width: corner.width };
};
