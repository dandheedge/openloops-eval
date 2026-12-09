import { createHash } from 'node:crypto';
import type { EvalLLMMessage, EvalLLMRequest, RequestSummary } from './types.js';

/**
 * Serializes any JSON value to a string whose output does not depend on the
 * order in which object keys were written. Arrays keep their order, because
 * message and tool-call order carries meaning.
 */
export function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return value === undefined ? 'null' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

function digestInput(request: EvalLLMRequest): unknown {
    return {
        messages: normalizeSystemClock(request.messages),
        tools: (request.tools ?? []).map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
        })),
        toolChoice: request.toolChoice,
        temperature: request.temperature,
        thinking: request.thinking,
        provider: request.provider,
        modelName: request.modelName,
    };
}

/**
 * openloops stamps a clock into every request: a `now_utc` (and
 * `day_of_week`) field inside the CONTEXT message it builds, and timestamps
 * inside the system prompt. Those values are normalized before hashing, so
 * a cassette recorded on one day still matches a replay on another. The
 * normalization is field-scoped and system-scoped: a date the user actually
 * wrote, or a date in a tool result, is real content and still changes the
 * digest.
 */
const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const BARE_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const BARE_TIME = /\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g;

function normalizeVolatileText(text: string): string {
    return text
        .replace(ISO_TIMESTAMP, '<TIMESTAMP>')
        .replace(BARE_DATE, '<DATE>')
        .replace(BARE_TIME, '<TIME>');
}

const NOW_UTC_FIELD = /"now_utc"\s*:\s*"[^"]*"/g;
const DAY_OF_WEEK_FIELD = /"day_of_week"\s*:\s*"[^"]*"/g;

function normalizeClockFields(text: string): string {
    return text
        .replace(NOW_UTC_FIELD, '"now_utc":"<CLOCK>"')
        .replace(DAY_OF_WEEK_FIELD, '"day_of_week":"<CLOCK>"');
}

function normalizeSystemClock(messages: EvalLLMMessage[]): EvalLLMMessage[] {
    return messages.map((message) => {
        let { content } = message;
        if (typeof content === 'string') {
            content = normalizeClockFields(content);
            if (message.role === 'system') {
                content = normalizeVolatileText(content);
            }
        }
        return { ...message, content };
    });
}

/**
 * A sha256 digest over the parts of a chat request that decide the model's
 * behavior. Volatile fields (session, answer and actor identifiers, the
 * origin name, the call reference, embedded timestamps) are excluded or
 * normalized, so the same logical request digests to the same value on
 * every run.
 */
export function digestOf(request: EvalLLMRequest): string {
    return createHash('sha256')
        .update(stableStringify(digestInput(request)))
        .digest('hex');
}

/** A human-readable summary of a request, used in cassettes and drift reports. */
export function summarizeRequest(request: EvalLLMRequest): RequestSummary {
    const system = request.messages.find((message) => message.role === 'system');
    return {
        messageCount: request.messages.length,
        toolNames: (request.tools ?? []).map((tool) => tool.name),
        systemPromptChars: system ? system.content.length : 0,
    };
}
