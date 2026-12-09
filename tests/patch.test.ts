import { afterEach, describe, expect, test } from 'vitest';
import {
    CassetteExhaustedError,
    __setOriginalChatForTest,
    activatePlayback,
    activateRecorder,
    isPatchActive,
    restore,
} from '../src/patch.js';
import { LLMClient } from 'openloops/clients';
import type { Cassette, CassetteSlot } from '../src/cassette.js';
import { EvalPatchError } from '../src/errors.js';
import type { PatchEvents } from '../src/patch.js';
import type { EvalLLMRequest, EvalLLMResponse } from '../src/types.js';

/**
 * The patch snapshots `LLMClient.prototype.chat` at activation. The tests
 * replace that snapshot with a local fake through the test-only seam, so no
 * test ever constructs a real network request.
 */
const fakeOriginal = ((params: EvalLLMRequest): Promise<EvalLLMResponse> =>
    Promise.resolve({
        text: `original reply to ${params.messages.at(-1)?.content ?? ''}`,
        toolCalls: [],
        stopReason: 'stop',
        usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            costInUsd: 0.0001,
        },
    })) as unknown as typeof LLMClient.prototype.chat;

function playbackCassette(): Cassette {
    const response = (text: string): EvalLLMResponse => ({
        text,
        toolCalls: [],
        stopReason: 'stop',
        usage: {
            input: 10,
            output: 5,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 15,
            costInUsd: 0.001,
        },
    });
    return {
        name: 'two-slots',
        recordedAt: '2026-12-09T00:00:00.000Z',
        slots: [
            {
                requestDigest: 'a'.repeat(64),
                requestSummary: { messageCount: 2, toolNames: [], systemPromptChars: 0 },
                response: response('first reply'),
            },
            {
                requestDigest: 'b'.repeat(64),
                requestSummary: { messageCount: 4, toolNames: [], systemPromptChars: 0 },
                response: response('second reply'),
            },
        ],
    };
}

const request = (text: string): EvalLLMRequest => ({ messages: [{ role: 'user', content: text }] });

afterEach(() => {
    if (isPatchActive()) {
        restore();
    }
    __setOriginalChatForTest(undefined);
});

describe('activatePlayback', () => {
    test('serves slot responses in order and records matched calls', async () => {
        __setOriginalChatForTest(fakeOriginal);
        const cassette = playbackCassette();
        const events: PatchEvents = { calls: [] };
        activatePlayback(cassette, events);

        const client = new LLMClient();
        const first = await client.chat(request('one') as never);
        const second = await client.chat(request('two') as never);

        expect(first.text).toBe('first reply');
        expect(second.text).toBe('second reply');
        expect(events.calls).toHaveLength(2);
        expect(events.calls.every((call) => call.matched)).toBe(false);
        expect(events.calls[0]).toMatchObject({ slot: 0, matched: false });
    });

    test('a request whose digest matches the slot is recorded as matched', async () => {
        __setOriginalChatForTest(fakeOriginal);
        const cassette = playbackCassette();
        const matching: EvalLLMRequest = {
            messages: [
                { role: 'system', content: 'x' },
                { role: 'user', content: 'y' },
            ],
            tools: [],
        };
        const { digestOf } = await import('../src/digest.js');
        const firstSlot = cassette.slots[0];
        if (firstSlot) firstSlot.requestDigest = digestOf(matching);
        const events: PatchEvents = { calls: [] };
        activatePlayback(cassette, events);

        await new LLMClient().chat(matching as never);
        expect(events.calls[0]?.matched).toBe(true);
    });

    test('mutating a returned response does not change the cassette', async () => {
        __setOriginalChatForTest(fakeOriginal);
        const cassette = playbackCassette();
        activatePlayback(cassette, { calls: [] });

        const reply = await new LLMClient().chat(request('one') as never);
        reply.text = 'tampered';
        expect(cassette.slots[0]?.response.text).toBe('first reply');
    });

    test('running past the last slot throws CassetteExhaustedError with counts', async () => {
        __setOriginalChatForTest(fakeOriginal);
        const cassette = playbackCassette();
        activatePlayback(cassette, { calls: [] });
        const client = new LLMClient();
        await client.chat(request('one') as never);
        await client.chat(request('two') as never);

        await expect(client.chat(request('three') as never)).rejects.toBeInstanceOf(
            CassetteExhaustedError,
        );
        await expect(client.chat(request('four') as never)).rejects.toThrow(/two-slots.*2/);
    });

    test('activating while active throws EvalPatchError', () => {
        __setOriginalChatForTest(fakeOriginal);
        activatePlayback(playbackCassette(), { calls: [] });
        expect(() => activatePlayback(playbackCassette(), { calls: [] })).toThrow(EvalPatchError);
    });
});

describe('activateRecorder', () => {
    test('calls the original chat and records digest, summary and response', async () => {
        __setOriginalChatForTest(fakeOriginal);
        const slots: CassetteSlot[] = [];
        const events: PatchEvents = { calls: [] };
        activateRecorder(slots, events);

        const reply = await new LLMClient().chat(request('hello') as never);
        expect(reply.text).toBe('original reply to hello');
        expect(slots).toHaveLength(1);
        expect(slots[0]?.requestDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(slots[0]?.requestSummary.messageCount).toBe(1);
        expect(slots[0]?.response.text).toBe('original reply to hello');
        expect(events.calls[0]?.matched).toBe(true);
    });
});

describe('restore', () => {
    test('puts the original method back and clears the active flag', () => {
        __setOriginalChatForTest(fakeOriginal);
        activatePlayback(playbackCassette(), { calls: [] });
        expect(isPatchActive()).toBe(true);
        restore();
        expect(isPatchActive()).toBe(false);
        expect((LLMClient.prototype as { chat: unknown }).chat).toBe(fakeOriginal);
    });

    test('restoring without an active patch throws EvalPatchError', () => {
        expect(() => restore()).toThrow(EvalPatchError);
    });
});
