import { describe, expect, test } from 'vitest';
import { buildReport, buildTraceReport } from '../src/report.js';
import type { EvalReport } from '../src/report.js';
import type { Cassette } from '../src/cassette.js';
import type { PatchEvents } from '../src/patch.js';
import type { Chat } from 'openloops/chats';

function chatFixture(): Chat {
    return {
        lastAnswer: 'Expect rain in Berlin.',
        state: { status: 'idle' },
        // The real Chat entity carries its identifier as _id, not id.
        _id: 'chat-1',
        tasks: [
            {
                actions: [
                    {
                        name: 'weather_lookup',
                        args: { city: 'Berlin' },
                        status: 'completed',
                        error: undefined,
                    },
                    {
                        name: 'save_context',
                        args: { name: 'forecast' },
                        status: 'completed',
                        error: undefined,
                    },
                ],
            },
        ],
    } as unknown as Chat;
}

function cassetteFixture(): Cassette {
    const slot = (digest: string, costInUsd?: number) => ({
        requestDigest: digest,
        requestSummary: { messageCount: 2, toolNames: [], systemPromptChars: 0 },
        response: {
            text: 'reply',
            toolCalls: [],
            stopReason: 'stop' as const,
            usage: {
                input: 10,
                output: 5,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 15,
                costInUsd: costInUsd ?? 0.004,
            },
        },
    });
    return {
        name: 'weather-rain',
        recordedAt: '2026-12-09T00:00:00.000Z',
        slots: [slot('a'.repeat(64)), slot('b'.repeat(64))],
    };
}

const noDriftEvents: PatchEvents = {
    calls: [
        { digest: 'a'.repeat(64), matched: true, slot: 0 },
        { digest: 'b'.repeat(64), matched: true, slot: 1 },
    ],
};

describe('buildReport', () => {
    test('extracts answer, status, tool calls and cost from a successful run', () => {
        const report = buildReport({ data: chatFixture() }, noDriftEvents, cassetteFixture());
        expect(report.answer).toBe('Expect rain in Berlin.');
        expect(report.status).toBe('idle');
        expect(report.errorCode).toBeUndefined();
        expect(report.toolCalls).toEqual([
            {
                name: 'weather_lookup',
                args: { city: 'Berlin' },
                status: 'completed',
                error: undefined,
            },
            {
                name: 'save_context',
                args: { name: 'forecast' },
                status: 'completed',
                error: undefined,
            },
        ]);
        expect(report.costUsd).toBeCloseTo(0.008, 6);
        expect(report.llmCalls).toBe(2);
        expect(report.drift).toEqual([]);
        expect(report.chatId).toBe('chat-1');
    });

    test('builds a report from a result with only an errorCode and no data', () => {
        const report = buildReport(
            { errorCode: 'AGENT_RUN_FAILED' },
            { calls: [] },
            cassetteFixture(),
        );
        expect(report.errorCode).toBe('AGENT_RUN_FAILED');
        expect(report.answer).toBeUndefined();
        expect(report.toolCalls).toEqual([]);
        expect(report.costUsd).toBe(0);
        expect(report.llmCalls).toBe(0);
    });

    test('a slot without usage counts as zero cost, never NaN', () => {
        const cassette = cassetteFixture();
        delete (cassette.slots[1]?.response as unknown as Record<string, unknown>).usage;
        const report = buildReport({ data: chatFixture() }, noDriftEvents, cassette);
        expect(Number.isFinite(report.costUsd)).toBe(true);
        expect(report.costUsd).toBeCloseTo(0.004, 6);
    });

    test('an unmatched call becomes a drift entry naming the slot and both digests', () => {
        const events: PatchEvents = {
            calls: [
                { digest: 'c'.repeat(64), matched: false, slot: 0 },
                { digest: 'b'.repeat(64), matched: true, slot: 1 },
            ],
        };
        const report = buildReport({ data: chatFixture() }, events, cassetteFixture());
        expect(report.drift).toEqual([
            { slot: 0, expectedDigest: 'a'.repeat(64), actualDigest: 'c'.repeat(64) },
        ]);
    });
});

describe('buildTraceReport', () => {
    test('splits guard and node entries', () => {
        const report: EvalReport = buildReport(
            { data: chatFixture() },
            noDriftEvents,
            cassetteFixture(),
        );
        const traced = buildTraceReport(report, [
            { kind: 'guard', node: 'blockSecret' },
            { kind: 'node', node: 'reasoning_engine' },
            { kind: 'node', node: 'action_engine' },
            { kind: 'agent', node: 'run' },
        ]);
        expect(traced.guardsFired).toEqual(['blockSecret']);
        expect(traced.traceNodes).toEqual(['reasoning_engine', 'action_engine']);
    });

    test('a guard entry without a node falls back to its reasoning', () => {
        const report: EvalReport = buildReport(
            { data: chatFixture() },
            noDriftEvents,
            cassetteFixture(),
        );
        const traced = buildTraceReport(report, [
            { kind: 'guard', node: undefined, reasoning: 'blocked phone' },
        ]);
        expect(traced.guardsFired).toEqual(['blocked phone']);
    });
});
