import { LLMClient } from 'openloops/clients';
import { digestOf, summarizeRequest } from './digest.js';
import { EvalPatchError } from './errors.js';
import type { Cassette, CassetteSlot } from './cassette.js';
import type { EvalLLMRequest, EvalLLMResponse } from './types.js';

export { EvalPatchError };

/** Thrown when a run makes more LLM calls than the cassette has slots. */
export class CassetteExhaustedError extends EvalPatchError {
    readonly cassetteName: string;
    readonly slots: number;

    constructor(cassetteName: string, slots: number) {
        super(
            `Cassette '${cassetteName}' has ${String(slots)} slot${slots === 1 ? '' : 's'} and the run asked for one more. ` +
                'The loop now makes more LLM calls than were recorded. Record a new cassette, ' +
                'or extend this one with another slot.',
        );
        this.name = 'CassetteExhaustedError';
        this.cassetteName = cassetteName;
        this.slots = slots;
    }
}

export interface PatchCall {
    digest: string;
    matched: boolean;
    slot: number;
}

export interface PatchEvents {
    calls: PatchCall[];
}

type ChatMethod = typeof LLMClient.prototype.chat;

let originalChat: ChatMethod | null = null;
let activeReplacement: ChatMethod | null = null;
let originalForTest: ChatMethod | undefined;

/**
 * Test-only seam. When set, activations treat this function as the original
 * `chat`, so tests never touch the real client or the network. Nothing
 * outside the test suite should call it.
 */
export function __setOriginalChatForTest(fn: ChatMethod | undefined): void {
    originalForTest = fn;
}

function snapshotOriginal(): ChatMethod {
    const proto = LLMClient.prototype as { chat?: unknown };
    const target = originalForTest ?? (proto.chat as ChatMethod | undefined);
    if (typeof target !== 'function') {
        throw new EvalPatchError(
            `Cannot patch LLMClient.prototype.chat: expected a function, found ${typeof target}. ` +
                'The openloops version installed does not match the one this package supports (>=0.27.0 <0.28.0).',
        );
    }
    return target;
}

function install(replacement: ChatMethod): void {
    if (activeReplacement !== null) {
        throw new EvalPatchError(
            'A patch is already active. Call restore() before activating another one. ' +
                'A patch left active would serve cassette answers to every later test in this process.',
        );
    }
    originalChat = snapshotOriginal();
    activeReplacement = replacement;
    LLMClient.prototype.chat = activeReplacement;
}

/** True while a playback or recorder patch is installed. */
export function isPatchActive(): boolean {
    return activeReplacement !== null;
}

/**
 * Replaces `LLMClient.prototype.chat` so every LLM call of the process is
 * answered from the cassette, in slot order. Each call's request digest is
 * compared with the slot's stored digest and recorded in `events`, so drift
 * can be reported after the run. The cassette is never mutated: every caller
 * receives a deep copy of the slot response.
 */
export function activatePlayback(cassette: Cassette, events: PatchEvents): void {
    let next = 0;
    const replacement = (params: EvalLLMRequest): Promise<EvalLLMResponse> => {
        const current = next;
        next += 1;
        const slot = cassette.slots[current];
        if (current >= cassette.slots.length || !slot) {
            // A rejected promise, never a synchronous throw: callers of
            // `chat` await it, and a sync throw would escape their try/catch.
            return Promise.reject(new CassetteExhaustedError(cassette.name, cassette.slots.length));
        }
        const digest = digestOf(params);
        const matched = digest === slot.requestDigest;
        events.calls.push({ digest, matched, slot: current });
        return Promise.resolve(structuredClone(slot.response));
    };
    install(replacement);
}

/**
 * Replaces `LLMClient.prototype.chat` with a wrapper that calls the real
 * method and records each exchange (digest, summary, response) as a new
 * cassette slot. Used by record mode: one real, paid run produces the
 * cassette that replay mode plays back for free.
 */
export function activateRecorder(slots: CassetteSlot[], events: PatchEvents): void {
    const replacement = async function (
        this: unknown,
        params: EvalLLMRequest,
    ): Promise<EvalLLMResponse> {
        const original = originalChat as unknown as (
            this: unknown,
            params: EvalLLMRequest,
        ) => Promise<EvalLLMResponse>;
        const response = await original.call(this, params);
        const digest = digestOf(params);
        slots.push({
            requestDigest: digest,
            requestSummary: summarizeRequest(params),
            response: structuredClone(response),
        });
        events.calls.push({ digest, matched: true, slot: slots.length - 1 });
        return response;
    };
    install(replacement);
}

/**
 * Puts the real `chat` method back. Throws when no patch is active, and
 * verifies that the method being replaced is ours, so an unexpected change
 * to the prototype during a patch window is reported instead of silently
 * undone.
 */
export function restore(): void {
    if (activeReplacement === null || originalChat === null) {
        throw new EvalPatchError(
            'No patch is active. activatePlayback() or activateRecorder() must run first.',
        );
    }
    if (LLMClient.prototype.chat !== activeReplacement) {
        activeReplacement = null;
        originalChat = null;
        throw new EvalPatchError(
            'LLMClient.prototype.chat changed while the patch was active. ' +
                'Restoring would overwrite that change; the patch was dropped instead. ' +
                'Another library patched the same method during the eval run.',
        );
    }
    LLMClient.prototype.chat = originalChat;
    activeReplacement = null;
    originalChat = null;
}
