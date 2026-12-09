# openloops-eval

Deterministic evals and regression tests for [openloops](https://github.com/jbarcosdev/openloops) agents. Record a real run to a cassette. Replay the cassette offline, at no cost. Check what the agent did. Find prompt drift before your users see it.

[![npm version](https://img.shields.io/npm/v/openloops-eval)](https://www.npmjs.com/package/openloops-eval)
[![CI](https://github.com/dandheedge/openloops-eval/actions/workflows/ci.yml/badge.svg)](https://github.com/dandheedge/openloops-eval/actions/workflows/ci.yml)
[![Provenance](https://img.shields.io/npm/package/provenance/openloops-eval)](https://www.npmjs.com/package/openloops-eval)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-green)](./package.json)

## Terms

- **Request**: what the agent sends to the model. Messages, tools and settings.
- **Response**: what the model answers.
- **Cassette**: a JSON file. It holds recorded requests and responses, one slot per LLM call.
- **Slot**: one recorded exchange. It stores the request digest, a summary, and the response.
- **Digest**: a sha256 code that stands for one full request. The same request gives the same digest. One change in the request gives a different digest.
- **Drift**: a live request that no longer matches the recorded request of its slot.
- **Replay**: a run in which every LLM call is answered from the cassette.
- **Report**: the structured result of one eval run. Assertions read the report.

## The problem

`openloops` records everything: every LLM call with the raw provider response, every trace, every task ledger. Recording is half of an eval. The other half is missing:

- You cannot replay a run. Every test needs a real model. Real models cost money and fail without a cause.
- You cannot check what the agent did. A user finds the behavior change, not your test suite.
- No tool tells you which request changed when a prompt changes. The change ships in silence.

This package adds the missing half. Every openloops LLM call goes through one method: `LLMClient.prototype.chat`. This package replaces that method for the time of one test. The method returns answers from a cassette. The whole agent runs: the real `AgiLoop`, the real tool pipeline, the real workspace and persistence. Only the model is a tape.

## Install

```bash
npm install openloops-eval
npm install openloops nanosaas
```

`openloops` and `nanosaas` are peer dependencies. `openloops` is pinned to `>=0.27.0 <0.28.0`: the patch touches one method of one version. A different shape stops the tool with a named error. It never fails in silence.

## Quick start

With a cassette in hand, an eval is a normal test:

```ts
import { Actor, configure } from 'nanosaas/common';
import { Agent } from 'openloops/core';
import { AgiLoop } from 'openloops/loops';
import {
    answerContains,
    assertChecked,
    calledTool,
    costBelow,
    loadCassette,
    noDrift,
    ranWithoutError,
    runEval,
} from 'openloops-eval';

configure({ appName: 'openloops' });

const report = await runEval({
    agent: new Agent({ loop: new AgiLoop(), tools: [weatherLookup] }),
    message: 'Will it rain in Berlin today?',
    actor: Actor.fromClaims({ userId: myUser.id }),
    cassette: await loadCassette('evals/weather.cassette.json'),
});

assertChecked(report, [
    answerContains('rain'),
    calledTool('weather_lookup', { city: 'Berlin' }),
    costBelow(0.01),
    ranWithoutError(),
    noDrift(),
]);
```

No model. No API key. No network. The [`evals/`](./evals) directory holds this exact suite. It evaluates the stock `AgiLoop` with a local weather tool.

## How it works

```
recordEval  (once, real model, paid)          runEval  (CI, offline, free)
      │                                            │
      │ wraps LLMClient.prototype.chat             │ replaces LLMClient.prototype.chat
      ▼                                            ▼
 agent.run ──► real model ──► cassette.json ──► agent.run ──► slot answers
               every exchange                     digest compared per slot
               saved as a slot
```

The patch is opt-in and windowed:

1. `runEval` activates the patch.
2. The run executes.
3. `runEval` restores the real method in a `finally` block. An error never leaves the patch active for later tests.

A second activation while one is active throws an error. A change to the prototype during the patch window is reported. The package never overwrites such a change.

## Cassettes

```json
{
    "name": "weather-rain",
    "slots": [
        {
            "requestDigest": "b7254163521119944a97c7752a84c35675d85d1d9887785f462e37683c1de9cf",
            "requestSummary": { "messageCount": 2, "toolNames": [], "systemPromptChars": 6124 },
            "response": {
                "text": "{\"can_answer\":false,\"answer\":\"\",\"reasoning\":\"...\"}",
                "toolCalls": [],
                "stopReason": "stop",
                "usage": { "input": 500, "output": 40, "totalTokens": 540, "costInUsd": 0.001 }
            }
        }
    ]
}
```

Each slot holds one LLM call, in order. The `text` of a response is what the openloops skill expects. The `AgiLoop` skills speak JSON: `fast_responder` answers `can_answer`, the reasoning engine answers `actions`, and the `respond` action takes an `answer` argument. Record one run with `recordEval` and read the tape. That is the fastest way to learn the format.

The tool validates each cassette on load. A cassette without a name fails. A cassette without slots fails. A slot without a digest fails. A response without `usage` fails. Every failure is a named `EvalPatchError`. No crash three functions later.

### Request digests and drift

Every slot stores the sha256 digest of the request that produced its response:

- **Excluded:** session, answer and actor identifiers, the origin name, the call reference. These values change on every run.
- **Normalized:** the clock that openloops stamps into every request. The fields `now_utc` and `day_of_week` of the CONTEXT message count as clock. Timestamps inside the system prompt count as clock. A digest that expires at midnight has no use.
- **Compared:** all other content. Messages, tools, settings, model. A date that the user wrote is content. A date in a tool result is content. Content changes the digest.

On replay, the tool compares the digest of each live request with the stored digest of its slot. A mismatch becomes a drift entry in the report. Bump your loop version, change a system prompt, or rename a tool: `noDrift()` fails, and the report names the exact call whose request changed. A silent prompt change becomes a named test failure.

Verified: the digests are equal across processes, across users, and across days.

## Recording a cassette

Record mode runs the agent once against a real model and writes the tape:

```ts
import { recordEval, saveCassette } from 'openloops-eval';

const { cassette, report } = await recordEval({
    agent: new Agent({ loop: new AgiLoop(), tools: [weatherLookup] }),
    message: 'Will it rain in Berlin today?',
    actor,
    name: 'weather-rain',
    model: { provider: 'deepseek', model: 'deepseek-chat' },
});

await saveCassette(cassette, 'evals/weather-rain.cassette.json');
```

See [`examples/record.ts`](./examples/record.ts) (`npm run record`). Record once, by hand. Replay forever in CI.

A run that makes more LLM calls than the cassette has slots fails with `CassetteExhaustedError`. The error names the cassette and its slot count. That error is itself a signal: the shape of the loop changed.

## The report and assertions

`runEval` returns a report. The report is built from the run result, the task's action ledger, and the traces of the run:

```ts
interface EvalReport {
    answer?: string; // the final answer
    status?: string; // agent status: idle, failed, ...
    errorCode?: string; // run error code, if any
    toolCalls: { name: string; args: Record<string, unknown>; status?: string; error?: string }[]; // every action, also loop actions such as respond
    guardsFired: string[]; // guardrail trace entries
    traceNodes: string[]; // loop nodes that ran
    costUsd: number; // sum of cassette usage actually served
    llmCalls: number;
    drift: { slot: number; expectedDigest: string; actualDigest: string }[];
    chatId?: string;
}
```

`check(report, assertions)` returns every failure. `check` never throws. `assertChecked` throws an `EvalCheckError`. The message lists each failure next to a compact report: the answer, the tool calls, the guards, the cost, the drift. One failure output shows the whole run.

| Assertion                         | Passes when                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `answerMatches(pattern)`          | The final answer matches a regex or substring                                   |
| `answerContains(text)`            | The final answer contains the text                                              |
| `calledTool(name, argsContains?)` | The tool ran, with arguments that contain the given values (partial deep match) |
| `toolCallCount(n)`                | The run made exactly `n` tool calls                                             |
| `costBelow(usd)`                  | The cost of the run stayed under the ceiling                                    |
| `guardFired(name)`                | The guard fired during the run                                                  |
| `ranWithoutError()`               | The run finished without an error code                                          |
| `noDrift()`                       | Every live request digest matched its slot                                      |

A custom check is a plain function: `(report) => string | null`. `null` passes. A string is the failure message.

## Running the example suite

The suite in [`evals/`](./evals) evaluates the stock `AgiLoop` — the loop of the maintainer — with a local weather tool. `openloops` runs for real, so the suite needs a MongoDB for persistence:

```bash
docker compose up -d   # local MongoDB
npm test               # unit tests always; eval suites skip without OPENLOOPS_DB_URI
```

Copy `.env.example` to `.env`. In CI, a `mongo:7` service container replaces docker compose. See [ci.yml](.github/workflows/ci.yml).

## What this is not

1. **Digests compare requests, not meaning.** Two prompts can differ in one word and give the same drift signal either way. Drift tells you _where_ the code changed. Drift does not tell you if the new behavior is better. The assertions answer that question.
2. **Playback trusts the cassette.** A cassette from an older `openloops` minor can pass while the live behavior moved. Record your cassettes again when you upgrade `openloops`.
3. **Cassettes hold your prompts and tool outputs word for word.** Do not commit a cassette that holds private data.
4. **The patch is version-pinned.** It replaces one method on one minor of `openloops`. A different shape stops the run with a named error. An upgrade past `0.27.x` needs a patch check, not only a version bump.
5. **Record mode costs money.** One real run per cassette. That is the full cost of this approach. Replays are free.

## Roadmap

- Fuzzy request matching: match by request signature, not order
- A CLI runner (`npx openloops-eval`) on top of the library
- Parallel eval suites with a shared cassette fixture

## License

[MIT](./LICENSE)
