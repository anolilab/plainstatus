/** What the setup does to this computer: it asks, runs other commands and opens the browser. A test replaces all of it. */
import { spawn } from "node:child_process";
import { platform } from "node:os";
import { basename, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

export interface RunOptions {
    env?: Record<string, string>;
    /** What the command reads. For secrets, which would be seen as an argument. */
    input?: string;
    /** The person sees what it says, and it may ask back. Otherwise its output is returned. */
    isShown?: boolean;
}

export interface Tools {
    /** What to type to run the setup once more, from where the person is. */
    again: string;
    /** Enter takes the fallback. Without one it asks again. */
    ask: (question: string, fallback?: string) => Promise<string>;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    open: (address: string) => Promise<void>;
    run: (command: string, options: string[], more?: RunOptions) => Promise<{ code: number; output: string }>;
    say: (line: string) => void;
    wait: (ms: number) => Promise<void>;
}

const NOT_FOUND = 127;

/** Both are scripts of Node, and only Node starts them in the same way on every system. */
const programOf = (command: string, folder: string): string[] => {
    if (command === "wrangler") {
        // In full, as the command runs in that folder already.
        return [process.execPath, resolve(folder, "node_modules/wrangler/bin/wrangler.js")];
    }

    const npm = process.env["npm_execpath"];

    return command === "npm" && npm !== undefined && basename(npm) === "npm-cli.js" ? [process.execPath, npm] : [command];
};

const OPENERS: Partial<Record<NodeJS.Platform, string[]>> = { darwin: ["open"], win32: ["rundll32", "url.dll,FileProtocolHandler"] };

const execute = async ([program = "", ...options]: string[], folder: string, { env, input, isShown = false }: RunOptions = {}) =>
    await new Promise<{ code: number; output: string }>((_resolve) => {
        const chunks: Buffer[] = [];
        // eslint-disable-next-line sonarjs/no-os-command-from-path -- the person's own computer, and the commands they installed.
        const child = spawn(program, options, {
            cwd: folder,
            env: { ...process.env, ...env },
            stdio: [input === undefined && isShown ? "inherit" : "pipe", isShown ? "inherit" : "pipe", isShown ? "inherit" : "ignore"],
        });

        child.stdout?.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
        });
        child.on("error", () => _resolve({ code: NOT_FOUND, output: "" }));
        child.on("close", (code) => _resolve({ code: code ?? 1, output: Buffer.concat(chunks).toString().trim() }));
        // A command that ends without reading is no error of ours.
        child.stdin?.on("error", () => undefined);
        child.stdin?.end(input);
    });

export const createTools = (folder: string): Tools => {
    const way = relative(process.cwd(), folder);

    return {
        again: `${way === "" ? "" : `cd ${way} && `}npm run setup`,
        ask: async (question, fallback) => {
            // One for each question, as the commands between them ask themselves.
            const terminal = createInterface({ input: process.stdin, output: process.stdout });

            try {
                for (;;) {
                    const typed = await terminal.question(`${question}${fallback === undefined ? "" : ` [${fallback}]`} `);
                    const answer = typed.trim() || fallback;

                    if (answer !== undefined) {
                        return answer;
                    }
                }
            } finally {
                terminal.close();
            }
        },
        fetch: async (url, init) => await fetch(url, init),
        open: async (address) => {
            await execute([...(OPENERS[platform()] ?? ["xdg-open"]), address], folder);
        },
        run: async (command, options, more) => await execute([...programOf(command, folder), ...options], folder, more),
        say: (line) => {
            console.log(line);
        },
        wait: async (ms) => {
            await new Promise((_resolve) => {
                setTimeout(_resolve, ms);
            });
        },
    };
};
