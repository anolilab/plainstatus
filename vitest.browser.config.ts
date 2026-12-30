import { defineConfig } from "vitest/config";

export default defineConfig({ test: { hookTimeout: 30_000, include: ["ui/**/*.browser.test.ts"], testTimeout: 15_000 } });
