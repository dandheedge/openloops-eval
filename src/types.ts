/**
 * Structural types for the arguments and return value of
 * `LLMClient.prototype.chat` in openloops. The openloops package does not
 * export these types through its public entry points, so this package
 * defines structurally compatible copies. They are private to this package:
 * everything exported below is internal-only except through the functions
 * that use it.
 */

export interface EvalLLMToolCall {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
}

export interface EvalLLMToolDefinition {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    strict?: boolean;
}

export type EvalLLMMessage =
    | { role: 'system'; content: string }
    | { role: 'user'; content: string }
    | { role: 'assistant'; content: string; toolCalls?: EvalLLMToolCall[]; native?: unknown }
    | { role: 'tool'; toolCallId: string; toolName: string; content: string; isError?: boolean };

/** The stable part of `LLMChatParams`. Volatile per-run fields are left out. */
export interface EvalLLMRequest {
    messages: EvalLLMMessage[];
    tools?: EvalLLMToolDefinition[];
    toolChoice?: 'auto' | 'none' | 'required';
    provider?: string;
    modelName?: string;
    temperature?: number;
    thinking?: string;
}

/** Structurally compatible with openloops' `LLMResponse`. */
export interface EvalLLMResponse {
    text: string;
    textBlocks?: string[];
    provider?: string;
    toolCalls: EvalLLMToolCall[];
    stopReason: 'stop' | 'length' | 'tool_use' | 'error' | 'aborted';
    usage: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
        totalTokens: number;
        costInUsd: number;
    };
    responseId?: string;
    model?: string;
    errorMessage?: string;
    native?: unknown;
}

export interface RequestSummary {
    messageCount: number;
    toolNames: string[];
    systemPromptChars: number;
}
