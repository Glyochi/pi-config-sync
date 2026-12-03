import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installRetryPolicy } from "./shared/retry-policy.ts";

// No settings overrides: main retains its native retry/compaction configuration.
export default function (pi: ExtensionAPI) {
	installRetryPolicy(pi);
}
