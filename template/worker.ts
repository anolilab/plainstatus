import { createChecker } from "@anolilab/plainstatus/worker";

import page from "./status.config.ts";

// Runs the checks, and looks a second time from another continent before a part is called down.
export { Elsewhere } from "@anolilab/plainstatus/worker";

export default createChecker([page]);
