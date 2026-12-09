import { describe, expect, test } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCassette, saveCassette, validateCassette } from '../src/cassette.js';
import type { Cassette } from '../src/cassette.js';
import { EvalPatchError } from '../src/errors.js';
import type { EvalLLMResponse } from '../src/types.js';

function response(text: string): EvalLLMResponse {
    return {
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
    };
}

function validCassette(): Cassette {
    return {
        name: 'weather-rain',
        recordedAt: '2026-12-09T00:00:00.000Z',
        model: { provider: 'deepseek', model: 'deepseek-chat' },
        slots: [
            {
                requestDigest: 'a'.repeat(64),
                requestSummary: {
                    messageCount: 2,
                    toolNames: ['weather_lookup'],
                    systemPromptChars: 24,
                },
                response: response('Checking the weather.'),
            },
        ],
    };
}

describe('validateCassette', () => {
    test('accepts a valid cassette', () => {
        expect(validateCassette(validCassette())).toEqual(validCassette());
    });

    test('rejects a value without a name', () => {
        const broken = validCassette() as unknown as Record<string, unknown>;
        delete broken.name;
        expect(() => validateCassette(broken)).toThrow(EvalPatchError);
    });

    test('rejects a cassette without slots', () => {
        const broken = validCassette();
        broken.slots = [];
        expect(() => validateCassette(broken)).toThrow(/slot/i);
    });

    test('rejects a slot without a requestDigest', () => {
        const broken = validCassette();
        delete (broken.slots[0] as unknown as Record<string, unknown> | undefined)?.requestDigest;
        expect(() => validateCassette(broken)).toThrow(/digest/i);
    });

    test('rejects a response without usage', () => {
        const broken = validCassette();
        delete (broken.slots[0]?.response as unknown as Record<string, unknown> | undefined)?.usage;
        expect(() => validateCassette(broken)).toThrow(/usage/i);
    });

    test('rejects a response without toolCalls', () => {
        const broken = validCassette();
        delete (broken.slots[0]?.response as unknown as Record<string, unknown> | undefined)
            ?.toolCalls;
        expect(() => validateCassette(broken)).toThrow(/toolCalls/i);
    });
});

describe('saveCassette and loadCassette', () => {
    test('a saved cassette loads back equal', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'openloops-eval-'));
        const path = join(dir, 'weather.cassette.json');
        try {
            await saveCassette(validCassette(), path);
            const text = await readFile(path, 'utf8');
            expect(text).toContain('weather-rain');
            expect(await loadCassette(path)).toEqual(validCassette());
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('loading a file that is not valid JSON fails with EvalPatchError', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'openloops-eval-'));
        const path = join(dir, 'broken.cassette.json');
        try {
            await writeFile(path, 'not json', 'utf8');
            await expect(loadCassette(path)).rejects.toThrow(EvalPatchError);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('loading a JSON file that is not a cassette fails with EvalPatchError', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'openloops-eval-'));
        const path = join(dir, 'wrong.cassette.json');
        try {
            await writeFile(path, JSON.stringify({ nope: true }), 'utf8');
            await expect(loadCassette(path)).rejects.toThrow(EvalPatchError);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
