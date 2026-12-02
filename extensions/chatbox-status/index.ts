import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, Text } from "@earendil-works/pi-tui";
import {
	ASK_USER_BLOCKED_EVENT,
	CHATBOX_TIMING_ENTRY_TYPE,
	isAskUserBlockedEventPayload,
	isTimingEntryData,
	type TimingEntryData,
} from "../shared/contracts.ts";
import {
	emptyModelTimeState,
	finishModelGeneration,
	formatDuration,
	settleAgentRun,
	startAgentRun,
	startModelGeneration,
	type AgentOutcome,
} from "./state.ts";
import { createAskUserEscapeHandler } from "./question-input.ts";

/** Timing annotations and questionnaire-only Escape protection; no editor or policy ownership. */
export default function chatboxStatus(pi: ExtensionAPI): void {
	let timing = emptyModelTimeState();
	let outcome: AgentOutcome = "completed";
	let askUserBlocked = false;
	let removeEscapeListener: (() => void) | undefined;
	const unsubscribeQuestion = pi.events.on(ASK_USER_BLOCKED_EVENT, (payload) => {
		if (isAskUserBlockedEventPayload(payload)) askUserBlocked = payload.active;
	});

	pi.registerEntryRenderer<TimingEntryData>(CHATBOX_TIMING_ENTRY_TYPE, (entry, _options, theme) => {
		if (!isTimingEntryData(entry.data)) return undefined;
		const data = entry.data;
		const color = data.outcome === "completed" ? "dim" : data.outcome === "aborted" ? "warning" : "error";
		const metadata = [data.model, data.thinkingLevel].filter(Boolean);
		const label = `Model time: ${formatDuration(data.durationMs)} · ${data.outcome}`;
		return new Text(theme.fg(color, label) + (metadata.length ? theme.fg("dim", ` · ${metadata.join(" · ")}`) : ""), 0, 0);
	});
	pi.on("session_start", (_event, ctx) => {
		removeEscapeListener?.();
		removeEscapeListener = undefined;
		askUserBlocked = false;
		timing = emptyModelTimeState();
		outcome = "completed";
		if (ctx.mode === "tui") {
			removeEscapeListener = ctx.ui.onTerminalInput(
				createAskUserEscapeHandler(() => askUserBlocked, (data) => matchesKey(data, Key.escape)),
			);
		}
	});
	pi.on("agent_start", () => { timing = startAgentRun(timing); outcome = "completed"; });
	pi.on("message_start", (event) => {
		if (event.message.role === "assistant" && timing.current) {
			timing = startModelGeneration(timing, performance.now(), event.message);
		}
	});
	pi.on("message_end", (event) => {
		if (event.message.role === "assistant" && timing.current) {
			timing = finishModelGeneration(timing, performance.now(), event.message);
		}
	});
	pi.on("agent_before_settle", (event) => {
		outcome = event.outcome;
		timing = finishModelGeneration(timing, performance.now());
	});
	pi.on("agent_settled", () => {
		timing = settleAgentRun(timing, outcome, performance.now());
		if (timing.last) {
			try { pi.appendEntry(CHATBOX_TIMING_ENTRY_TYPE, { schemaVersion: 1, ...timing.last }); }
			catch { /* A display annotation must not affect settlement. */ }
		}
	});
	pi.on("session_shutdown", () => {
		unsubscribeQuestion();
		removeEscapeListener?.();
		removeEscapeListener = undefined;
		askUserBlocked = false;
		timing = emptyModelTimeState();
	});
}
