// A scripted model for tests and offline runs: it answers each turn with the tool calls it was given.
// It reads nothing and decides nothing, so a run with it is the same every time.
import type { Model, ModelRequest, ModelResponse } from '@sandpit/connectors';

export interface FakeTurn {
  /** Text the model says this turn. */
  text?: string;
  /** Tool calls of this turn, in order. */
  tools?: { name: string; input: Record<string, unknown> }[];
  usage?: { input_tokens: number; output_tokens: number };
  /** Wait this long before answering. */
  delayMs?: number;
  /** Fail this call, as a dropped connection would. */
  fail?: boolean;
}

/** A list of turns, or a function that makes the turn for call number `n` (from 0). */
export type FakeScript = readonly FakeTurn[] | ((n: number, req: ModelRequest) => FakeTurn);

export interface FakeModel extends Model {
  /** Every request received, in order. */
  readonly calls: ModelRequest[];
}

export function createFakeModel(script: FakeScript, opts: { available?: boolean } = {}): FakeModel {
  const calls: ModelRequest[] = [];
  let ids = 0;
  return {
    calls,
    available: () => opts.available !== false,
    async message(req: ModelRequest): Promise<ModelResponse> {
      const n = calls.length;
      calls.push(structuredClone(req));
      // When the script runs out the model has nothing more to say.
      const turn: FakeTurn = (typeof script === 'function' ? script(n, req) : script[n]) ?? {};
      if (turn.delayMs) await new Promise((r) => setTimeout(r, turn.delayMs));
      if (turn.fail) throw new Error('the model call failed');
      const content: unknown[] = [];
      if (turn.text) content.push({ type: 'text', text: turn.text });
      for (const tool of turn.tools ?? []) {
        ids += 1;
        content.push({ type: 'tool_use', id: `toolu_${ids}`, name: tool.name, input: tool.input });
      }
      return {
        content,
        stop_reason: (turn.tools ?? []).length > 0 ? 'tool_use' : 'end_turn',
        usage: turn.usage ?? { input_tokens: 0, output_tokens: 0 },
        ms: turn.delayMs ?? 0,
      };
    },
  };
}
