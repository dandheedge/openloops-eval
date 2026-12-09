import type { ActorLike } from 'nanosaas/common';
import type { Agent } from 'openloops/core';
import { listAgentTracesByChat } from 'openloops/traces';
import { activatePlayback, activateRecorder, restore } from './patch.js';
import type { PatchEvents } from './patch.js';
import { buildReport, buildTraceReport } from './report.js';
import type { EvalReport } from './report.js';
import type { Cassette, CassetteSlot } from './cassette.js';

/** One cassette slot per LLM call the run made, in order. */
export interface RecordResult {
    cassette: Cassette;
    report: EvalReport;
}

function emptyEvents(): PatchEvents {
    return { calls: [] };
}

/**
 * Runs an agent with every LLM call answered from the cassette. No model,
 * no network, no cost. Returns a report built from the run result, the
 * cassette events and the run's traces. The patch is always restored before
 * this returns, also when the run throws.
 */
export async function runEval(props: {
    agent: Agent;
    message: string;
    actor: ActorLike;
    cassette: Cassette;
}): Promise<EvalReport> {
    const events = emptyEvents();
    activatePlayback(props.cassette, events);
    let result;
    try {
        result = await props.agent.run({
            input: { message: props.message },
            actor: props.actor,
        });
    } finally {
        restore();
    }
    let report = buildReport(result, events, props.cassette);
    const chatId = report.chatId;
    if (chatId) {
        try {
            // The chat's traces belong to the actor, so the read needs the
            // same actor that ran the agent.
            const traces = await listAgentTracesByChat({ chatId, actor: props.actor });
            report = buildTraceReport(report, traces.items);
        } catch {
            // Trace enrichment is best effort: an eval without trace access
            // still has answer, tool, cost and drift assertions.
        }
    }
    return report;
}

/**
 * Runs the agent for real, once, against the model the agent is configured
 * with, and records every LLM exchange as a cassette slot. This is the paid
 * half of record/replay: run it by hand, save the cassette, and let
 * `runEval` replay it for free forever after.
 */
export async function recordEval(props: {
    agent: Agent;
    message: string;
    actor: ActorLike;
    name: string;
    model?: { provider: string; model: string };
}): Promise<RecordResult> {
    const slots: CassetteSlot[] = [];
    const events = emptyEvents();
    activateRecorder(slots, events);
    let result;
    try {
        result = await props.agent.run({
            input: { message: props.message },
            actor: props.actor,
        });
    } finally {
        restore();
    }
    const cassette: Cassette = {
        name: props.name,
        recordedAt: new Date().toISOString(),
        ...(props.model ? { model: props.model } : {}),
        slots,
    };
    const report = buildReport(result, events, cassette);
    return { cassette, report };
}
