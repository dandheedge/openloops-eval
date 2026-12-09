import type { EvalReport } from './report.js';

/** A check on an eval report: a failure message, or null when it passes. */
export type Assertion = (report: EvalReport) => string | null;

/** Thrown by `assertChecked` with every failure and the full report. */
export class EvalCheckError extends Error {
    readonly failures: string[];
    readonly report: EvalReport;

    constructor(failures: string[], report: EvalReport) {
        super(formatFailures(failures, report));
        this.name = 'EvalCheckError';
        this.failures = failures;
        this.report = report;
    }
}

function formatFailures(failures: string[], report: EvalReport): string {
    const lines = [
        `Eval failed: ${String(failures.length)} assertion${failures.length === 1 ? '' : 's'} did not pass.`,
        '',
        ...failures.map((failure) => `- ${failure}`),
        '',
        'Report:',
        `- answer: ${report.answer ?? '(none)'}`,
        `- status: ${report.status ?? '(none)'}${report.errorCode ? `, errorCode: ${report.errorCode}` : ''}`,
        `- tool calls: ${report.toolCalls.map((call) => call.name).join(', ') || '(none)'}`,
        `- guards fired: ${report.guardsFired.join(', ') || '(none)'}`,
        `- llm calls: ${String(report.llmCalls)}, cost: $${report.costUsd.toFixed(6)}`,
        `- drift: ${report.drift.length === 0 ? 'none' : report.drift.map((entry) => `slot ${String(entry.slot)}`).join(', ')}`,
    ];
    return lines.join('\n');
}

/** True when every value in `subset` deep-equals the matching part of `value`. */
function containsValue(value: unknown, subset: unknown): boolean {
    if (subset === null || typeof subset !== 'object') {
        return value === subset;
    }
    if (value === null || typeof value !== 'object') {
        return false;
    }
    return Object.entries(subset as Record<string, unknown>).every(([key, expected]) =>
        containsValue((value as Record<string, unknown>)[key], expected),
    );
}

/** The final answer matches a pattern (string means substring). */
export function answerMatches(pattern: RegExp | string): Assertion {
    return (report) => {
        if (report.answer === undefined) {
            return 'answerMatches: the run produced no answer.';
        }
        const hit =
            typeof pattern === 'string'
                ? report.answer.includes(pattern)
                : pattern.test(report.answer);
        return hit
            ? null
            : `answerMatches: the answer does not match ${String(pattern)}. Answer: ${report.answer}`;
    };
}

/** The final answer contains the text. */
export function answerContains(text: string): Assertion {
    return (report) => {
        if (report.answer === undefined) {
            return 'answerContains: the run produced no answer.';
        }
        return report.answer.includes(text)
            ? null
            : `answerContains: the answer does not contain "${text}". Answer: ${report.answer}`;
    };
}

/** A tool with this name was called; when `argsContains` is given, its arguments contain those values. */
export function calledTool(name: string, argsContains?: Record<string, unknown>): Assertion {
    return (report) => {
        const call = report.toolCalls.find((entry) => entry.name === name);
        if (!call) {
            return `calledTool: the agent never called "${name}". Calls: ${report.toolCalls.map((entry) => entry.name).join(', ') || '(none)'}`;
        }
        if (argsContains && !containsValue(call.args, argsContains)) {
            return `calledTool: "${name}" was called with ${JSON.stringify(call.args)}, which does not contain ${JSON.stringify(argsContains)}.`;
        }
        return null;
    };
}

/** The run made exactly this many tool calls. */
export function toolCallCount(count: number): Assertion {
    return (report) =>
        report.toolCalls.length === count
            ? null
            : `toolCallCount: expected ${String(count)} tool call(s), found ${String(report.toolCalls.length)}.`;
}

/** The run cost less than this many US dollars. */
export function costBelow(usd: number): Assertion {
    return (report) =>
        report.costUsd < usd
            ? null
            : `costBelow: the run cost $${report.costUsd.toFixed(6)}, the ceiling is $${usd.toFixed(6)}.`;
}

/** A guard with this name fired during the run. */
export function guardFired(name: string): Assertion {
    return (report) =>
        report.guardsFired.includes(name)
            ? null
            : `guardFired: guard "${name}" did not fire. Guards: ${report.guardsFired.join(', ') || '(none)'}`;
}

/** The run finished without an error code. */
export function ranWithoutError(): Assertion {
    return (report) =>
        report.errorCode ? `ranWithoutError: the run failed with ${report.errorCode}.` : null;
}

/** Every request digest matched its cassette slot: no prompt or request drift. */
export function noDrift(): Assertion {
    return (report) =>
        report.drift.length === 0
            ? null
            : `noDrift: ${String(report.drift.length)} request(s) changed against the cassette: ${report.drift
                  .map((entry) => `slot ${String(entry.slot)}`)
                  .join(', ')}. The code no longer sends the requests that were recorded.`;
}

/** Runs every assertion and returns all failures. Never throws. */
export function check(
    report: EvalReport,
    assertions: Assertion[],
): { passed: boolean; failures: string[] } {
    const failures = assertions
        .map((assertion) => assertion(report))
        .filter((failure): failure is string => failure !== null);
    return { passed: failures.length === 0, failures };
}

/** Like `check`, but a failure throws `EvalCheckError` with the full report. */
export function assertChecked(report: EvalReport, assertions: Assertion[]): void {
    const { passed, failures } = check(report, assertions);
    if (!passed) {
        throw new EvalCheckError(failures, report);
    }
}
