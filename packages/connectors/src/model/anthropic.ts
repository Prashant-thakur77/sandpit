// The Messages API through the gateway or direct. The model id always comes from the caller.
import type { Transport } from '../gateway.js';
import type { Model, ModelRequest, ModelResponse } from '../types.js';

export const DEFAULT_ANTHROPIC_VERSION = '2026-10-21';

export interface AnthropicOptions {
  transport: Transport;
  /** Value of the anthropic-version header. */
  version?: string;
  timeoutMs?: number;
  now?: () => number;
}

export function createAnthropicModel(opts: AnthropicOptions): Model {
  const now = opts.now ?? Date.now;
  return {
    available: () => true,
    async message(req: ModelRequest): Promise<ModelResponse> {
      const started = now();
      const body: Record<string, unknown> = {
        ...(req.extra ?? {}),
        model: req.model,
        max_tokens: req.max_tokens,
        system: req.system,
        messages: req.messages,
      };
      if (req.tools && req.tools.length > 0) body.tools = req.tools;
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'anthropic-version': opts.version ?? DEFAULT_ANTHROPIC_VERSION,
      };
      if (req.betas && req.betas.length > 0) headers['anthropic-beta'] = req.betas.join(',');
      const res = await opts.transport('v1/messages', {
        op: 'message',
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        timeoutMs: req.timeoutMs ?? opts.timeoutMs ?? 120_000,
        retry: req.retry,
        retryMs: 1000,
      });
      const json = (res.json ?? {}) as {
        content?: unknown;
        stop_reason?: unknown;
        usage?: { input_tokens?: unknown; output_tokens?: unknown };
      };
      return {
        content: Array.isArray(json.content) ? json.content : [],
        stop_reason: typeof json.stop_reason === 'string' ? json.stop_reason : 'unknown',
        usage: {
          input_tokens: typeof json.usage?.input_tokens === 'number' ? json.usage.input_tokens : 0,
          output_tokens: typeof json.usage?.output_tokens === 'number' ? json.usage.output_tokens : 0,
        },
        ms: now() - started,
      };
    },
  };
}
