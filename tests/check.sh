#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PI_CODING_AGENT_DIR="$ROOT"
export PI_OFFLINE=1
# SDK/local-fixture runs only: no external model/API calls, package installs, or Git sync.
node --experimental-strip-types --test \
	"$ROOT"/tests/*.test.mjs \
	"$ROOT"/extensions/permissions/tests/*.test.ts \
	"$ROOT"/extensions/permissions/tests/*.test.mjs \
	"$ROOT"/extensions/chatbox-status/tests/*.test.ts \
	"$ROOT"/extensions/chatbox-status/tests/*.test.mjs \
	"$ROOT"/extensions/usage-footer/tests/*.test.ts \
	"$ROOT"/extensions/usage-footer/tests/*.test.mjs \
	"$ROOT"/extensions/shared/tests/*.test.ts \
	"$ROOT"/extensions/agents/tests/*.test.mjs \
	"$ROOT"/extensions/learn/tests/*.test.mjs \
	"$ROOT"/extensions/questionnaire/tests/*.test.mjs
