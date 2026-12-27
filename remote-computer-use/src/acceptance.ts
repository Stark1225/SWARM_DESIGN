import { checked, Computer, inputs, type Operation } from './computer.ts';
import { Fault } from './errors.ts';
import type { Endpoint } from './http.ts';
import type { Frame } from './native.ts';

// The original Computer owns the lease, frame, budget, native app and receipt table.
// This temporary endpoint only admits the two halves of a specific three-round demo.
const flow = [
  'acquire',
  'observe',
  'resume',
  'observe',
  'act',
  'receipt',
  'observe',
  'release',
] as const;
type Sample = { challenge: string; initial: 0; final: 1; receipt: string };
export type End = 'passed' | 'cancelled' | 'expired' | 'failed';

export class Acceptance implements Endpoint {
  readonly rounds: Sample[] = [];
  readonly #computer: Computer;
  readonly #deadline: number;
  readonly #finish: (status: End) => void;
  #step = 0;
  #challenge = '';
  #receipt = '';
  #closed = false;
  #busy = false;

  constructor(session: string, deadline: number, finish: (status: End) => void) {
    this.#deadline = deadline;
    this.#finish = finish;
    this.#computer = new Computer({ envId: 'demo-' + session, backend: 'demo', maxActions: 1 });
  }

  revoke() {
    this.#closed = true;
    this.#computer.revoke();
  }

  #end(status: End) {
    this.revoke();
    this.#finish(status);
  }

  async call(op: Operation, params: unknown, caller: AbortSignal, via: 'http' | 'mcp') {
    if (this.#closed || Date.now() >= this.#deadline) throw new Fault('lease_gone', 410);
    if (op === 'identify') {
      const info = await this.#computer.call(op, params, caller);
      return { ...info, actions: ['click'] };
    }
    if (this.#busy) throw new Fault('busy');
    const cancel = op === 'release' && (flow[this.#step] !== 'release' || via !== 'mcp');
    if (op === 'receipt' && (flow[this.#step] !== 'receipt' || via !== 'mcp'))
      return this.#computer.call(op, params, caller);
    if (!cancel && (op !== flow[this.#step] || via !== (this.#step < 2 ? 'http' : 'mcp')))
      throw new Fault('acceptance_scope', 403);
    if (op === 'acquire') {
      const grant = checked(inputs.acquire, params);
      if (
        grant.target !== 'demo-counter' ||
        grant.observe_first !== true ||
        grant.run_id !== 'round-' + (this.rounds.length + 1)
      )
        throw new Fault('acceptance_scope', 403);
    }
    if (op === 'act') {
      const { action } = checked(inputs.act, params);
      if (action.type !== 'click' || action.x !== 540 || action.y !== 150)
        throw new Fault('acceptance_scope', 403);
    }
    this.#busy = true;
    try {
      const data = await this.#computer.call(op, params, caller);
      if (this.#closed) throw new Fault('lease_gone', 410);
      if (cancel) {
        this.#end('cancelled');
        return data;
      }
      this.#record(op, data);
      this.#step++;
      if (op === 'release') {
        this.rounds.push({
          challenge: this.#challenge,
          initial: 0,
          final: 1,
          receipt: this.#receipt,
        });
        this.#challenge = this.#receipt = '';
        this.#step = 0;
        if (this.rounds.length === 3) this.#end('passed');
      }
      return data;
    } catch (error) {
      if (op === 'act' || (error instanceof Fault && error.message === 'verification_failed'))
        this.#end('failed');
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  #record(op: Operation, data: Record<string, unknown>) {
    const invalid = () => {
      throw new Fault('verification_failed');
    };
    if (op === 'observe') {
      const image = data.demo as Frame['demo'];
      if (!image) return invalid();
      if (this.#step === 1) {
        if (
          image.count !== 0 ||
          !image.challenge ||
          this.rounds.some((r) => r.challenge === image.challenge)
        )
          return invalid();
        this.#challenge = image.challenge;
      } else if (this.#step === 3) {
        if (image.count !== 0 || image.challenge !== this.#challenge) invalid();
      } else if (image.count !== 1 || image.challenge !== null || image.receipt !== this.#receipt)
        invalid();
    }
    if (op === 'act') {
      const code = data.application_receipt;
      if (
        data.status !== 'applied' ||
        typeof code !== 'string' ||
        this.rounds.some((r) => r.receipt === code)
      )
        return invalid();
      this.#receipt = code;
    }
    if (
      op === 'receipt' &&
      (data.status !== 'applied' || data.application_receipt !== this.#receipt)
    )
      invalid();
  }
}
