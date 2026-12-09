/**
 * Record mode: run a real agent once, against a real model, and save every
 * LLM exchange as a cassette. From then on `runEval` replays it for free.
 *
 * Needs a local MongoDB (`docker compose up -d`), a model provider key in
 * .env, and a fallbackModel your provider supports. Run with:
 *
 *     npm run record
 */
import 'dotenv/config';
import { join } from 'node:path';
import { Actor, configure } from 'nanosaas/common';
import { Scope } from 'nanosaas/db';
import { createUser, ListUsersByProps } from 'nanosaas/users';
import { Agent } from 'openloops/core';
import { AgiLoop } from 'openloops/loops';
import { Tool } from 'openloops/tools';
import { recordEval, saveCassette } from '../src/index.js';

configure({ appName: 'openloops' });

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
    return new Agent({
        loop: new AgiLoop(),
        tools: [weatherLookup],
        fallbackModel: { provider: 'deepseek', model: 'deepseek-chat' },
    });
}

async function main(): Promise<void> {
    const email = 'weather-eval@example.com';
    const found = await ListUsersByProps({
        where: { email },
        scope: Scope.system('openloops-eval record'),
    });
    const user =
        found.items[0] ??
        (await createUser({
            payload: { email, password: 'weather-eval-password-1' },
            scope: Scope.system('openloops-eval record'),
        }));

    const { cassette, report } = await recordEval({
        agent: weatherAgent(),
        message: 'Will it rain in Berlin today?',
        actor: Actor.fromClaims({ userId: String(user._id) }),
        name: 'weather-rain-recorded',
        model: { provider: 'deepseek', model: 'deepseek-chat' },
    });

    const target = join(process.cwd(), 'evals', 'weather-rain-recorded.cassette.json');
    await saveCassette(cassette, target);

    console.log(`Saved ${String(cassette.slots.length)} slot(s) to ${target}`);
    console.log(`Answer: ${report.answer ?? '(none)'}`);
    console.log(`Tool calls: ${report.toolCalls.map((call) => call.name).join(', ') || '(none)'}`);
    console.log(`Cost: $${report.costUsd.toFixed(6)}`);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
