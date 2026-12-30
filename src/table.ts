/** The checker's two tables. It makes them itself, so that nobody has to. */

const TABLES = [
    /** One row per page, with everything that is kept about it (`PageState`). `minute` is the last one that was checked. */
    "CREATE TABLE IF NOT EXISTS page (id TEXT PRIMARY KEY, minute INTEGER NOT NULL, state TEXT NOT NULL)",
    /** The last word of each part that reports itself. */
    "CREATE TABLE IF NOT EXISTS report (page TEXT NOT NULL, part TEXT NOT NULL, at INTEGER NOT NULL, reading TEXT NOT NULL, PRIMARY KEY (page, part))",
];

/** Makes them when one is missed, and tries again. */
export const withTables = async <T>(db: D1Database, run: () => Promise<T>): Promise<T> => {
    try {
        return await run();
    } catch (error) {
        if (!(error instanceof Error && error.message.includes("no such table"))) {
            throw error;
        }

        await db.batch(TABLES.map((table) => db.prepare(table)));

        return await run();
    }
};
