import { readFile, writeFile } from 'node:fs/promises';
import { EvalPatchError } from './errors.js';
import type { EvalLLMResponse, RequestSummary } from './types.js';

export interface CassetteSlot {
    requestDigest: string;
    requestSummary: RequestSummary;
    response: EvalLLMResponse;
}

export interface Cassette {
    name: string;
    recordedAt: string;
    model?: { provider: string; model: string };
    slots: CassetteSlot[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
    throw new EvalPatchError(`Invalid cassette: ${message}`);
}

/**
 * Checks the shape of a loaded value and returns it as a `Cassette`.
 * Every structural problem fails with a named `EvalPatchError` message, so a
 * broken cassette file is never silently accepted.
 */
export function validateCassette(value: unknown): Cassette {
    if (!isRecord(value)) {
        fail('the root is not an object');
    }
    if (typeof value.name !== 'string' || value.name.length === 0) {
        fail('name is missing or empty');
    }
    if (!Array.isArray(value.slots) || value.slots.length === 0) {
        fail('slots are missing or empty');
    }
    if (value.model !== undefined && !isRecord(value.model)) {
        fail('model is not an object');
    }
    value.slots.forEach((slot: unknown, index: number) => {
        if (!isRecord(slot)) {
            fail(`slot ${String(index)} is not an object`);
        }
        if (typeof slot.requestDigest !== 'string' || slot.requestDigest.length === 0) {
            fail(`slot ${String(index)} has no requestDigest`);
        }
        if (
            !isRecord(slot.requestSummary) ||
            typeof slot.requestSummary.messageCount !== 'number'
        ) {
            fail(`slot ${String(index)} has no requestSummary`);
        }
        const response = slot.response;
        if (!isRecord(response)) {
            fail(`slot ${String(index)} has no response`);
        }
        if (typeof response.text !== 'string') {
            fail(`slot ${String(index)} response has no text`);
        }
        if (!Array.isArray(response.toolCalls)) {
            fail(`slot ${String(index)} response has no toolCalls array`);
        }
        if (!isRecord(response.usage) || typeof response.usage.costInUsd !== 'number') {
            fail(`slot ${String(index)} response has no usage with costInUsd`);
        }
    });
    return value as unknown as Cassette;
}

/** Loads a cassette from a JSON file and validates it. */
export async function loadCassette(path: string): Promise<Cassette> {
    let text: string;
    try {
        text = await readFile(path, 'utf8');
    } catch (error) {
        throw new EvalPatchError(`Cannot read cassette at ${path}: ${(error as Error).message}`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new EvalPatchError(
            `Cassette at ${path} is not valid JSON: ${(error as Error).message}`,
        );
    }
    return validateCassette(parsed);
}

/** Writes a cassette to a JSON file with stable, reviewable formatting. */
export async function saveCassette(cassette: Cassette, path: string): Promise<void> {
    const text = `${JSON.stringify(validateCassette(cassette), null, 4)}\n`;
    await writeFile(path, text, 'utf8');
}
