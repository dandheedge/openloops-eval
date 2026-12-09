/**
 * The openloops-eval example suite. It evaluates a real `AgiLoop` with one
 * local tool, fully offline: every LLM call is answered from
 * `weather.cassette.json`. Needs a local MongoDB (`docker compose up -d`);
 * it is skipped when OPENLOOPS_DB_URI is not set.
 *
 * This file is the shape we recommend for your own suites: load a cassette,
 * build the agent exactly as your product builds it, run the message, and
 * assert on the report.
 */
import 'dotenv/config';
import { beforeAll, describe, expect, test } from 'vitest';
import { Actor, configure } from 'nanosaas/common';
import { Scope } from 'nanosaas/db';
import { createUser, ListUsersByProps } from 'nanosaas/users';
import { Agent } from 'openloops/core';
import { AgiLoop } from 'openloops/loops';
import { Tool } from 'openloops/tools';
import { join } from 'node:path';
import {
    answerContains,
    assertChecked,
    calledTool,
    costBelow,
    loadCassette,
    noDrift,
    ranWithoutError,
    runEval,
    toolCallCount,
} from '../src/index.js';

const dbUri = process.env.OPENLOOPS_DB_URI;

describe.skipIf(!dbUri)('example: the weather agent', () => {
    let actor: Actor;

    beforeAll(async () => {
        configure({ appName: 'openloops' });
        // A stable user: the agent's profile is loaded on every run, and a
        // stable actor keeps the recorded request digests meaningful.
        const email = 'weather-eval@example.com';
        const found = await ListUsersByProps({
            where: { email },
            scope: Scope.system('openloops-eval example'),
        });
        const existing = found.items[0];
        const user =
            existing ??
            (await createUser({
                payload: { email, password: 'weather-eval-password-1' },
                scope: Scope.system('openloops-eval example'),
            }));
        actor = Actor.fromClaims({ userId: String(user._id) });
    });

    function weatherAgent(): Agent {
        const weatherLookup = new Tool({
            name: 'weather_lookup',
            description: 'Look up the current weather forecast for one city',
            parameters: {
                type: 'object',
                properties: {
                    city: { type: 'string', description: 'The name of the city' },
                },
                required: ['city'],
            },
            handler: (args: Record<string, unknown>) =>
                Promise.resolve({ data: { city: args.city, forecast: 'rain', temperatureC: 14 } }),
        });
        return new Agent({ loop: new AgiLoop(), tools: [weatherLookup] });
    }

    test(
        'answers from the weather tool, offline, with no request drift',
        { timeout: 60000 },
        async () => {
            const cassette = await loadCassette(
                join(process.cwd(), 'evals', 'weather.cassette.json'),
            );
            const report = await runEval({
                agent: weatherAgent(),
                message: 'Will it rain in Berlin today?',
                actor,
                cassette,
            });

            assertChecked(report, [
                answerContains('rain'),
                calledTool('weather_lookup', { city: 'Berlin' }),
                toolCallCount(2),
                costBelow(0.01),
                ranWithoutError(),
                noDrift(),
            ]);
            expect(report.llmCalls).toBe(3);
        },
    );
});
