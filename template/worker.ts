import { createChecker } from "@anolilab/plainstatus/worker";

import page from "./status.config.ts";

// Looks a second time from another continent before a part is called down.
export { Elsewhere } from "@anolilab/plainstatus/worker";

export default createChecker([page]);
