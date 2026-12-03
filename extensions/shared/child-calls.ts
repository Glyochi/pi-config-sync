import { PERMISSIONS_CHILD_CALL_EVENT } from "./contracts.ts";

/** Ask the policy owner to run a supported bridge in its own deny-child-approval scope.
 * Different Pi extensions can have isolated module caches, so never share an
 * AsyncLocalStorage singleton by importing it into both extensions.
 */
export async function runChildCall<T>(events: { emit(name: string, payload: unknown): void }, sessionId: string, path: string, execute: () => Promise<T>): Promise<T> {
	let result: Promise<T> | undefined;
	events.emit(PERMISSIONS_CHILD_CALL_EVENT, { schemaVersion: 1, sessionId, path, execute, respond(value: Promise<T>) { result = value; } });
	if (!result) throw new Error("The permissions owner did not establish a child-call scope; refusing an unsafe bridge");
	return result;
}
