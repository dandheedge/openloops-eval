import { describe, expect, test } from 'vitest';
import { digestOf, stableStringify, summarizeRequest } from '../src/digest.js';
import type { EvalLLMRequest } from '../src/types.js';

function baseRequest(): EvalLLMRequest {
    return {
        provider: 'deepseek',
        modelName: 'deepseek-chat',
        messages: [
            { role: 'system', content: 'You are a weather agent.' },
            { role: 'user', content: 'Will it rain in Berlin?' },
        ],
        tools: [
            {
                name: 'weather_lookup',
                description: 'Look up the weather',
                parameters: { type: 'object', properties: { city: { type: 'string' } } },
            },
        ],
        toolChoice: 'auto',
        temperature: 0.2,
    };
}

describe('stableStringify', () => {
    test('object key order does not change the output', () => {
        expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
    });

    test('array order is preserved', () => {
        expect(stableStringify(['a', 'b'])).not.toBe(stableStringify(['b', 'a']));
    });

    test('nested object keys are sorted too', () => {
        expect(stableStringify({ z: { y: 1, x: 2 } })).toBe(stableStringify({ z: { x: 2, y: 1 } }));
    });
});

describe('digestOf', () => {
    test('volatile fields are excluded from the digest', () => {
        const a = baseRequest();
        const b: EvalLLMRequest & Record<string, unknown> = {
            ...baseRequest(),
            origin: 'reasoning_engine',
            sessionId: 'session-1',
            answerId: 'answer-1',
            actor: { userId: 'u1' },
            callRef: { turn: 3 },
        };
        expect(digestOf(b)).toBe(digestOf(a));
    });

    test('a different message changes the digest', () => {
        const a = baseRequest();
        const b = baseRequest();
        b.messages = [...a.messages, { role: 'assistant', content: 'Let me check.' }];
        expect(digestOf(b)).not.toBe(digestOf(a));
    });

    test('a different tool list changes the digest', () => {
        const a = baseRequest();
        const b = baseRequest();
        b.tools = [];
        expect(digestOf(b)).not.toBe(digestOf(a));
    });

    test('the digest is 64 hex characters', () => {
        expect(digestOf(baseRequest())).toMatch(/^[0-9a-f]{64}$/);
    });

    test('timestamps embedded in message content are normalized', () => {
        const a = baseRequest();
        const b = baseRequest();
        (a.messages[0] as { content: string }).content =
            'Current time: 2026-12-09T13:35:38.332Z. Date: 2026-12-09.';
        (b.messages[0] as { content: string }).content =
            'Current time: 2027-01-02T09:12:00.001Z. Date: 2027-01-02.';
        expect(digestOf(a)).toBe(digestOf(b));
    });

    test('the now_utc clock field in a user message is normalized', () => {
        const a = baseRequest();
        const b = baseRequest();
        (a.messages[1] as { content: string }).content =
            '{"CONTEXT":{"now_utc":"2026-12-09T14:12:17.410Z","day_of_week":"Wednesday"},"INPUT":{"user_message":"hi"}}';
        (b.messages[1] as { content: string }).content =
            '{"CONTEXT":{"now_utc":"2027-03-15T09:44:02.999Z","day_of_week":"Saturday"},"INPUT":{"user_message":"hi"}}';
        expect(digestOf(a)).toBe(digestOf(b));
    });

    test('other content of the CONTEXT message still changes the digest', () => {
        const a = baseRequest();
        const b = baseRequest();
        (a.messages[1] as { content: string }).content =
            '{"CONTEXT":{"now_utc":"2026-12-09T14:12:17.410Z","INPUT":{"user_message":"hi"}}}';
        (b.messages[1] as { content: string }).content =
            '{"CONTEXT":{"now_utc":"2026-12-09T14:12:17.410Z","INPUT":{"user_message":"hello there"}}}';
        expect(digestOf(a)).not.toBe(digestOf(b));
    });

    test('a date in user content changes the digest', () => {
        const a = baseRequest();
        const b = baseRequest();
        (a.messages[1] as { content: string }).content = 'Will it rain on 2026-12-09?';
        (b.messages[1] as { content: string }).content = 'Will it rain on 2027-01-02?';
        expect(digestOf(a)).not.toBe(digestOf(b));
    });

    test('a content change next to a timestamp still changes the digest', () => {
        const a = baseRequest();
        const b = baseRequest();
        (a.messages[0] as { content: string }).content =
            'time 2026-12-09T13:35:38.332Z then call tools';
        (b.messages[0] as { content: string }).content =
            'time 2027-05-05T01:02:03.004Z then call nothing';
        expect(digestOf(a)).not.toBe(digestOf(b));
    });
});

describe('summarizeRequest', () => {
    test('counts messages and lists tool names', () => {
        const summary = summarizeRequest(baseRequest());
        expect(summary.messageCount).toBe(2);
        expect(summary.toolNames).toEqual(['weather_lookup']);
        expect(summary.systemPromptChars).toBe('You are a weather agent.'.length);
    });
});
