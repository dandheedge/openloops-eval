import { describe, expect, test } from 'vitest';
import {
    answerContains,
    answerMatches,
    assertChecked,
    calledTool,
    check,
    costBelow,
    EvalCheckError,
    guardFired,
    noDrift,
    ranWithoutError,
    toolCallCount,
} from '../src/assertions.js';
import type { EvalReport } from '../src/report.js';

function reportFixture(overrides: Partial<EvalReport> = {}): EvalReport {
    return {
        answer: 'Expect rain in Berlin today.',
        status: 'idle',
        toolCalls: [
            {
                name: 'weather_lookup',
                args: { city: 'Berlin', units: 'metric' },
                status: 'completed',
            },
            { name: 'respond', args: {}, status: 'completed' },
        ],
        guardsFired: ['blockSecret'],
        traceNodes: ['reasoning_engine', 'action_engine'],
        costUsd: 0.004,
        llmCalls: 2,
        drift: [],
        ...overrides,
    };
}

describe('answer assertions', () => {
    test('answerMatches passes on a regex hit and fails on a miss', () => {
        expect(answerMatches(/rain/i)(reportFixture())).toBeNull();
        const failure = answerMatches(/snow/)(reportFixture());
        expect(failure).toMatch(/snow/);
    });

    test('answerMatches treats a string as a substring pattern', () => {
        expect(answerMatches('rain')(reportFixture())).toBeNull();
    });

    test('answerMatches fails when there is no answer', () => {
        const failure = answerMatches(/rain/)(reportFixture({ answer: undefined }));
        expect(failure).toMatch(/no answer/i);
    });

    test('answerContains passes and fails', () => {
        expect(answerContains('Berlin')(reportFixture())).toBeNull();
        expect(answerContains('Tokyo')(reportFixture())).toMatch(/Tokyo/);
    });
});

describe('tool assertions', () => {
    test('calledTool matches a name', () => {
        expect(calledTool('weather_lookup')(reportFixture())).toBeNull();
    });

    test('calledTool with argsContains does a partial deep match', () => {
        expect(calledTool('weather_lookup', { city: 'Berlin' })(reportFixture())).toBeNull();
    });

    test('calledTool fails on wrong arg value', () => {
        const failure = calledTool('weather_lookup', { city: 'Tokyo' })(reportFixture());
        expect(failure).toMatch(/city/);
    });

    test('calledTool fails when the tool was never called', () => {
        const failure = calledTool('send_email')(reportFixture());
        expect(failure).toMatch(/send_email/);
    });

    test('toolCallCount compares the number of calls', () => {
        expect(toolCallCount(2)(reportFixture())).toBeNull();
        expect(toolCallCount(1)(reportFixture())).toMatch(/1/);
    });
});

describe('run-quality assertions', () => {
    test('costBelow passes at zero cost and fails above the ceiling', () => {
        expect(costBelow(0.01)(reportFixture())).toBeNull();
        expect(costBelow(0.001)(reportFixture())).toMatch(/0\.004/);
    });

    test('guardFired matches a fired guard', () => {
        expect(guardFired('blockSecret')(reportFixture())).toBeNull();
        expect(guardFired('blockPhone')(reportFixture())).toMatch(/blockPhone/);
    });

    test('ranWithoutError fails when the run has an errorCode', () => {
        expect(ranWithoutError()(reportFixture())).toBeNull();
        const failure = ranWithoutError()(reportFixture({ errorCode: 'AGENT_RUN_FAILED' }));
        expect(failure).toMatch(/AGENT_RUN_FAILED/);
    });

    test('noDrift fails and names the drifted slot', () => {
        const drifted = reportFixture({
            drift: [{ slot: 0, expectedDigest: 'a', actualDigest: 'c' }],
        });
        const failure = noDrift()(drifted);
        expect(failure).toMatch(/slot 0/);
    });
});

describe('check and assertChecked', () => {
    test('check collects every failure, never throws', () => {
        const result = check(reportFixture(), [
            answerMatches(/snow/),
            calledTool('send_email'),
            guardFired('blockSecret'),
        ]);
        expect(result.passed).toBe(false);
        expect(result.failures).toHaveLength(2);
    });

    test('check passes when every assertion passes', () => {
        expect(check(reportFixture(), [answerMatches(/rain/), noDrift()]).passed).toBe(true);
    });

    test('assertChecked throws EvalCheckError listing failures and the answer', () => {
        try {
            assertChecked(reportFixture(), [answerMatches(/snow/)]);
            expect.unreachable('assertChecked must throw');
        } catch (error) {
            expect(error).toBeInstanceOf(EvalCheckError);
            const checkError = error as EvalCheckError;
            expect(checkError.failures).toHaveLength(1);
            expect(checkError.message).toContain('snow');
            expect(checkError.message).toContain('Expect rain in Berlin today.');
            expect(checkError.message).toContain('weather_lookup');
        }
    });

    test('assertChecked does not throw when everything passes', () => {
        expect(() => assertChecked(reportFixture(), [noDrift()])).not.toThrow();
    });
});
