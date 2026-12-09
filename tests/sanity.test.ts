import { describe, expect, test } from 'vitest';

describe('package skeleton', () => {
    test('the library entrypoint resolves', async () => {
        const evalLib = await import('../src/index.js');
        expect(Object.keys(evalLib).length).toBeGreaterThanOrEqual(0);
    });
});
