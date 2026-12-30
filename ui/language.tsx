/** For a visitor who gets a language that is not theirs. The browser's own list opens: it is the best one on a phone, and with a keyboard. */
import type { Language } from "../src/texts.ts";
import { useShow } from "./show.ts";

/** What a language calls itself: "Deutsch". */
const nameOf = (language: string): string => {
    const name = new Intl.DisplayNames([language], { type: "language" }).of(language) ?? language;

    return name.slice(0, 1).toLocaleUpperCase(language) + name.slice(1);
};

export const LanguageSwitch = () => {
    const { choose, data, language, texts } = useShow();

    if ((data.languages ?? []).length < 2) {
        return null;
    }

    return (
        // Without a script nothing can be switched. The room is kept, so that the script moves nothing.
        <span
            class={`relative inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 font-medium hover:bg-step has-focus-visible:outline-2 has-focus-visible:outline-ink ${choose ? "" : "invisible"}`}
        >
            <svg aria-hidden="true" class="size-4 flex-none fill-none stroke-current stroke-[1.4]" viewBox="0 0 16 16">
                <path d="M8 1.7a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 0 0 0-12.6ZM1.9 8h12.2M8 1.7c4 3.7 4 8.9 0 12.6M8 1.7c-4 3.7-4 8.9 0 12.6" />
            </svg>
            <span aria-hidden="true" class="uppercase max-[22rem]:hidden">
                {language.slice(0, 2)}
            </span>
            {choose && (
                <select
                    aria-label={texts.language()}
                    class="absolute inset-0 w-full cursor-pointer appearance-none bg-page text-ink opacity-0"
                    onChange={({ currentTarget }) => {
                        choose(currentTarget.value as Language);
                    }}
                    value={language}
                >
                    {data.languages?.map((entry) => (
                        <option key={entry} lang={entry} value={entry}>
                            {nameOf(entry)}
                        </option>
                    ))}
                </select>
            )}
        </span>
    );
};
