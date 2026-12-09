import type { Cassette } from './cassette.js';
import type { PatchEvents } from './patch.js';

/** The structured result of one eval run. `check()` asserts against it. */
export interface EvalReport {
    answer?: string;
    status?: string;
    errorCode?: string;
    toolCalls: { name: string; args: Record<string, unknown>; status?: string; error?: string }[];
    guardsFired: string[];
    traceNodes: string[];
    costUsd: number;
    llmCalls: number;
    drift: { slot: number; expectedDigest: string; actualDigest: string }[];
    chatId?: string;
}

/**
 * Minimal structural view of `AgentRunResult` and the parts of `Chat` the
 * report reads. openloops exports the real types, but the report only needs
 * these fields, and tests build fixtures without the full entity machinery.
 */
interface RunResultLike {
    data?: {
        _id?: unknown;
        lastAnswer?: string;
        state?: { status?: string } | undefined;
        tasks?: {
            actions?: {
                name?: string;
                args?: Record<string, unknown>;
                status?: string;
                error?: { message?: string };
            }[];
        }[];
    };
    error?: string;
    errorCode?: string;
}

/** Builds a report from the run result, the patch events and the cassette. Pure. */
export function buildReport(
    result: RunResultLike,
    events: PatchEvents,
    cassette: Cassette,
): EvalReport {
    const chat = result.data;
    const toolCalls = (chat?.tasks ?? []).flatMap((task) =>
        (task.actions ?? []).map((action) => ({
            name: action.name ?? 'unknown',
            args: action.args ?? {},
            status: action.status,
            error: action.error?.message,
        })),
    );
    const costUsd = events.calls.reduce((total, call) => {
        const usage = cassette.slots[call.slot]?.response.usage as
            { costInUsd?: number } | undefined;
        const cost = usage?.costInUsd;
        return total + (typeof cost === 'number' ? cost : 0);
    }, 0);
    return {
        answer: chat?.lastAnswer,
        status: chat?.state?.status,
        errorCode: result.errorCode,
        toolCalls,
        guardsFired: [],
        traceNodes: [],
        costUsd,
        llmCalls: events.calls.length,
        drift: events.calls
            .filter((call) => !call.matched)
            .map((call) => ({
                slot: call.slot,
                expectedDigest: cassette.slots[call.slot]?.requestDigest ?? '(slot missing)',
                actualDigest: call.digest,
            })),
        // The Chat entity carries its identifier as `_id` (an ObjectId),
        // not `id`. Trace lookups need the string form.
        chatId: chat ? stringifyId(chat._id) : undefined,
    };
}

function stringifyId(value: unknown): string | undefined {
    if (typeof value === 'string') {
        return value.length > 0 ? value : undefined;
    }
    if (value === null || value === undefined) {
        return undefined;
    }
    // A nanosaas ObjectId stringifies to its 24-hex form through a custom
    // toString; the static type is unknown, so the rule cannot see that.
    // eslint-disable-next-line @typescript-eslint/no-base-to-string
    const text = String(value);
    return text.length > 0 && text !== '[object Object]' ? text : undefined;
}

interface TraceEntryLike {
    kind?: 'skill' | 'node' | 'agent' | 'guard';
    node?: string;
    reasoning?: string;
}

/** Fills `guardsFired` and `traceNodes` from the run's trace entries. Pure. */
export function buildTraceReport(report: EvalReport, traceItems: TraceEntryLike[]): EvalReport {
    return {
        ...report,
        guardsFired: traceItems
            .filter((entry) => entry.kind === 'guard')
            .map((entry) => entry.node ?? entry.reasoning ?? 'guard'),
        traceNodes: traceItems
            .filter((entry) => entry.kind === 'node')
            .map((entry) => entry.node ?? 'node'),
    };
}
