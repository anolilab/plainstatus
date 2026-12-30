-- One row per page, with everything that is kept about it as JSON (`PageState` in `src/rules.ts`): states, times and minutes, no personal data.
-- `minute` is the last minute that was checked.
CREATE TABLE page (
    id TEXT PRIMARY KEY,
    minute INTEGER NOT NULL,
    state TEXT NOT NULL
);
