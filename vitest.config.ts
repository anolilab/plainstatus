import { defineConfig } from "vitest/config";

export default defineConfig({
    // `worker.test.ts` starts the Workers runtime once, for a real D1.
    test: { hookTimeout: 60_000, include: ["src/**/*.test.ts", "ui/**/*.test.tsx"], testTimeout: 5000 },
});
