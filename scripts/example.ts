/** Does what a new user does, up to the first deploy: `init`, then the Worker is bundled as Cloudflare would get it. `pnpm example`. */
import { execFileSync } from "node:child_process";
import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const folder = join(root, ".example");
const run = (command: string, options: string[]): void => {
    execFileSync(command, options, { cwd: folder, stdio: "inherit" });
};

await rm(folder, { force: true, recursive: true });
await mkdir(join(folder, "node_modules/@anolilab"), { recursive: true });
// What `npm install` would do with a published version.
await symlink(root, join(folder, "node_modules/@anolilab/plainstatus"), "dir");

run(process.execPath, [
    join(root, "dist/cli.js"),
    "init",
    ".",
    ...["--name", "Example", "--site", "https://example.com", "--url", "https://status.example.com", "--repository", "example/status", "--author", "octocat"],
]);
run(join(root, "node_modules/.bin/wrangler"), ["deploy", "--dry-run", "--outdir", "dist"]);
