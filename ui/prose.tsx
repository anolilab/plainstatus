import type { ComponentChildren } from "preact";

/** Links, bold and code are formatted. Everything else stays the text it is, so nothing in a post can become a part of the page. */
// eslint-disable-next-line sonarjs/regex-complexity -- four short forms, and none can hold the sign it begins with.
const INLINE = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^[\]\n]+)\]\((https?:[^\s)]+)\)|(https?:[^\s<>()]+)/gu;
/** These belong to the sentence, not to the address in it. */
const AFTER_ADDRESS = /[.,;:!?'"]$/u;
const PARAGRAPHS = /\n{2,}/u;

const inline = (text: string): ComponentChildren[] => {
    const nodes: ComponentChildren[] = [];
    let position = 0;

    for (const match of text.matchAll(INLINE)) {
        const [whole, bold, code, label, address, bare] = match;

        nodes.push(text.slice(position, match.index));
        position = match.index + whole.length;

        if (bold !== undefined) {
            nodes.push(<strong class="font-semibold">{bold}</strong>);
        } else if (code !== undefined) {
            nodes.push(<code class="rounded-sm bg-step px-1 font-mono text-[0.9em]">{code}</code>);
        } else if (bare === undefined) {
            nodes.push(<a href={address}>{label}</a>);
        } else {
            const target = bare.replace(AFTER_ADDRESS, "");

            position -= bare.length - target.length;
            nodes.push(<a href={target}>{target}</a>);
        }
    }

    return [...nodes, text.slice(position)];
};

/** The paragraphs of an update. `before` stands at the start of the first one. */
export const Prose = ({ before, class: className, lang, text }: { before?: ComponentChildren; class?: string; lang?: string; text: string }) => (
    <>
        {text
            .replaceAll("\r\n", "\n")
            .split(PARAGRAPHS)
            .map((paragraph, index) => (
                <p class={className} key={index} lang={lang}>
                    {index === 0 && before}
                    {paragraph.split("\n").map((line, row) => (
                        <>
                            {row > 0 && <br />}
                            {inline(line)}
                        </>
                    ))}
                </p>
            ))}
    </>
);
