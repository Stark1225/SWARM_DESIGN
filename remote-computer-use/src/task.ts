import { z } from 'zod';
import { Computer, checked, inputs, type Approve, type PrepareInput } from './computer.ts';
import { Fault } from './errors.ts';
import { targetSchema, type Desktop, type WindowTarget } from './native.ts';

export const sampleText = 'SWARM 文档测试';
const scope = z.strictObject({
  task_id: inputs.acquire.shape.run_id,
  thread_id: inputs.acquire.shape.thread_id,
  env_id: inputs.acquire.shape.env_id,
  target: inputs.resume.shape.target,
});
export const taskInputs = {
  identify: inputs.identify,
  submit: scope.extend({ kind: z.literal('textedit_sample') }),
  resume: scope,
  status: scope,
  cancel: scope,
  finish: scope,
};
export type TaskOperation = keyof typeof taskInputs;
type Binding = z.infer<typeof scope>;
const activeStates = [
  'preparing',
  'awaiting_confirmation',
  'running',
  'cancelling',
  'saving',
] as const;
export const terminalStates = [
  'cancelled',
  'expired',
  'failed',
  'rejected',
  'unknown',
  'unverified',
  'passed',
] as const;
type TaskState = (typeof activeStates)[number] | (typeof terminalStates)[number];
export const taskIdentity = z.strictObject({
  version: z.literal('1'),
  kind: taskInputs.submit.shape.kind,
  env_id: scope.shape.env_id,
  target: scope.shape.target,
  backend: z.literal('macos'),
  ttl_ms: z.int().min(1).max(180000),
  input_policy: z.literal('confirm_each'),
  max_actions: z.literal(1),
  actions: z.tuple([z.literal('set_text')]),
});
const progress = taskInputs.submit.extend({ expires_at: z.int().nonnegative() });
export const taskReport = z.union([
  progress.extend({
    status: z.literal('passed'),
    initial: z.literal('empty'),
    receipt: z.literal('applied'),
    body: z.literal('matched'),
    release: z.literal('released'),
    save: z.literal('saved'),
  }),
  progress.extend({
    status: z.enum([...activeStates, ...terminalStates.filter((s) => s !== 'passed')]),
    initial: z.enum(['unchecked', 'empty']),
    receipt: z.enum(['none', 'applied', 'unknown', 'rejected']),
    body: z.enum(['unchecked', 'matched']),
    release: z.enum(['none', 'released', 'revoked']),
    save: z.enum(['unchecked', 'pending', 'changed', 'unavailable']),
    error: z
      .string()
      .regex(/^[a-z_]{1,64}$/)
      .optional(),
  }),
]);
export const taskAcknowledgement = z.strictObject({ status: z.literal('closed') });
export type TaskOptions = {
  envId: string;
  ttlMs?: number;
  deadline?: number;
  onUpdate?: (stage: TaskState) => void;
  onFinish?: () => void;
  target: WindowTarget;
  approve: Approve;
  prepareInput?: PrepareInput;
  inspect: (target: WindowTarget) => 'empty' | 'matched';
  saved: (
    target: WindowTarget,
    signal: AbortSignal,
  ) => Promise<'saved' | 'pending' | 'changed' | 'unavailable'>;
};
export class DocumentTask {
  readonly #computer: Computer;
  readonly #options: TaskOptions;
  readonly #target: string;
  #binding?: Binding;
  #lease?: string;
  #work?: Promise<Record<string, unknown>>;
  readonly #stop = new AbortController();
  readonly #shutdown = new AbortController();
  #expires = 0;
  #expiryTimer?: NodeJS.Timeout;
  #closed = false;
  #state: TaskState = 'preparing';
  #initial = 'unchecked';
  #receipt = 'none';
  #body = 'unchecked';
  #release = 'none';
  #save = 'unchecked';
  #error?: string;
  constructor(options: TaskOptions, open?: () => Desktop) {
    const target = checked(targetSchema, options.target);
    if (!target.document) throw new Fault('document_scope');
    this.#options = { ...options, target };
    this.#target = [target.bundleId, target.pid, target.windowId].join(':');
    this.#computer = new Computer(
      {
        envId: options.envId,
        backend: 'macos',
        target,
        approve: options.approve,
        prepareInput: options.prepareInput,
        maxActions: 1,
        deadline: options.deadline,
        ttlMs: Math.min(180000, options.ttlMs ?? 180000),
      },
      open,
    );
  }
  // Mac operator view. Never include identifiers, filenames, frames or user input.
  summary() {
    return {
      status: this.#state,
      initial: this.#initial,
      receipt: this.#receipt,
      body: this.#body,
      release: this.#release,
      save: this.#save,
      ...(this.#error ? { error: this.#error } : {}),
    };
  }
  #result() {
    return taskReport.parse({
      ...this.#binding,
      kind: 'textedit_sample',
      expires_at: this.#expires,
      ...this.summary(),
    });
  }
  #update(state: TaskState) {
    this.#state = state;
    if (!this.#closed) {
      // Operator display failures cannot alter the outcome of a dispatched edit.
      try {
        this.#options.onUpdate?.(state);
      } catch {}
    }
  }
  async call(
    op: TaskOperation,
    params: unknown,
    caller?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (this.#closed) throw new Fault('task_closed', 410);
    if (caller?.aborted) throw new Fault('request_cancelled');
    if (op === 'identify') {
      checked(taskInputs.identify, params);
      const { env_id, backend, target, ttl_ms, input_policy, max_actions } =
        await this.#computer.call('identify', {});
      return taskIdentity.parse({
        version: '1',
        env_id,
        backend,
        target,
        ttl_ms,
        input_policy,
        max_actions,
        actions: ['set_text'],
        kind: 'textedit_sample',
      });
    }
    const signal = caller ? AbortSignal.any([caller, this.#stop.signal]) : this.#stop.signal;
    // All non-identity requests must name the same four-part binding.
    const parsed = checked(taskInputs[op], params);
    const binding = scope.parse({
      task_id: parsed.task_id,
      thread_id: parsed.thread_id,
      env_id: parsed.env_id,
      target: parsed.target,
    });
    if (binding.env_id !== this.#options.envId) throw new Fault('wrong_environment');
    if (binding.target !== this.#target) throw new Fault('wrong_target');
    if (this.#binding) {
      if (
        binding.task_id !== this.#binding.task_id ||
        binding.thread_id !== this.#binding.thread_id
      )
        throw new Fault('binding_mismatch');
      this.#expire();
      if (op === 'finish') {
        if (this.#work || (activeStates as readonly string[]).includes(this.#state))
          throw new Fault('task_pending');
        this.revoke();
        this.#options.onFinish?.();
        return taskAcknowledgement.parse({ status: 'closed' });
      }
      if (op === 'cancel') {
        if (this.#state === 'saving') return this.#result();
        this.#stop.abort();
        if (this.#work) return this.#work;
        if (this.#state === 'awaiting_confirmation') {
          this.#update('cancelling');
          return (this.#work = this.#run(async () => {
            await this.#releaseLease();
            this.#update('cancelled');
          }));
        }
      }
      if (op === 'resume' && this.#state === 'awaiting_confirmation')
        return (this.#work = this.#run(() => this.#resume(binding, signal)));
      return this.#result();
    }
    if (op !== 'submit') throw new Fault('task_missing', 404);
    // Bind before yielding to observation so simultaneous submits see the same task.
    this.#binding = binding;
    return (this.#work = this.#run(() => this.#submit(binding, signal)));
  }
  #expire() {
    if (this.#state !== 'awaiting_confirmation' || Date.now() < this.#expires) return;
    clearTimeout(this.#expiryTimer);
    this.#computer.revoke();
    this.#release = 'revoked';
    this.#error = 'lease_gone';
    this.#update('expired');
  }
  #failureState(): TaskState {
    if (this.#receipt === 'applied') return 'unverified';
    if (this.#receipt === 'unknown') return 'unknown';
    if (this.#stop.signal.aborted || this.#error === 'request_cancelled') return 'cancelled';
    if (this.#receipt === 'rejected') return 'rejected';
    return this.#error === 'lease_gone' ? 'expired' : 'failed';
  }

  async #run(step: () => Promise<void>) {
    try {
      await step();
    } catch (err) {
      const allowed = [
        'desktop_locked',
        'document_changed',
        'document_scope',
        'not_foreground',
        'target_obstructed',
        'window_mismatch',
        'focus_changed',
        'target_unavailable',
        'unsupported_control',
        'approval_denied',
        'lease_gone',
        'request_cancelled',
        'stale_frame',
        'outcome_unknown',
        'capture_failed',
        'binding_mismatch',
        'accessibility_required',
        'screen_recording_required',
        'driver_unavailable',
      ];
      this.#error =
        err instanceof Error && allowed.includes(err.message) ? err.message : 'task_failed';
      await this.#releaseLease();
      this.#update(this.#failureState());
    }
    this.#work = undefined;
    return this.#result();
  }
  async #releaseLease() {
    clearTimeout(this.#expiryTimer);
    if (!this.#lease || this.#release !== 'none') return;
    try {
      await this.#computer.call('release', { lease_id: this.#lease });
      this.#release = 'released';
    } catch {
      this.#computer.revoke();
      this.#release = 'revoked';
    }
  }
  async #submit(binding: Binding, caller?: AbortSignal) {
    const { task_id: run_id, ...rest } = binding;
    this.#update('preparing');
    const grant = await this.#computer.call(
      'acquire',
      { ...rest, run_id, observe_first: true },
      caller,
    );
    this.#lease = String(grant.lease_id);
    this.#expires = Number(grant.expires_at);
    await this.#computer.call('observe', { lease_id: this.#lease }, caller);
    if (this.#options.inspect(this.#options.target) !== 'empty')
      throw new Fault('document_changed');
    this.#initial = 'empty';
    if (caller?.aborted) throw new Fault('request_cancelled');
    this.#update('awaiting_confirmation');
    this.#expiryTimer = setTimeout(
      () => this.#expire(),
      Math.max(0, this.#expires - Date.now()),
    ).unref();
    this.#expire();
  }
  async #resume(binding: Binding, caller?: AbortSignal) {
    this.#update('running');
    const { task_id: run_id, ...rest } = binding;
    const id = { lease_id: this.#lease };
    const grant = await this.#computer.call('resume', { ...rest, run_id, ...id }, caller);
    if (grant.remaining_actions !== 1 || grant.expires_at !== this.#expires)
      throw new Fault('binding_mismatch');
    const frame = await this.#computer.call('observe', id, caller);
    if (this.#options.inspect(this.#options.target) !== 'empty')
      throw new Fault('document_changed');
    const key = { ...id, action_id: 'document-write' };
    const action = {
      type: 'set_text',
      text: sampleText,
      x: Math.floor(Number(frame.width) / 2),
      y: Math.floor(Number(frame.height) / 2),
    };
    // An OS error can follow an actual edit. Only consult the original ledger entry.
    let failure: unknown;
    try {
      await this.#computer.call('act', { ...key, frame_id: frame.frame_id, action }, caller);
    } catch (err) {
      failure = err;
    }
    const receipt = await this.#computer.call('receipt', key).catch(() => undefined);
    if (
      !receipt ||
      receipt.frame_id !== frame.frame_id ||
      receipt.action_id !== key.action_id ||
      receipt.status !== 'applied'
    ) {
      if (
        receipt?.status === 'rejected' &&
        receipt.frame_id === frame.frame_id &&
        receipt.action_id === key.action_id
      ) {
        this.#receipt = 'rejected';
        throw failure ?? new Fault('approval_denied');
      }
      this.#receipt = 'unknown';
      throw new Fault('outcome_unknown');
    }
    this.#receipt = 'applied';
    const fresh = await this.#computer.call('observe', id);
    if (
      fresh.frame_id === frame.frame_id ||
      this.#options.inspect(this.#options.target) !== 'matched'
    )
      throw new Fault('document_changed');
    this.#body = 'matched';
    await this.#releaseLease();
    if (this.#release !== 'released') throw new Fault('lease_gone');
    this.#update('saving');
    const disk = await this.#options
      .saved(this.#options.target, this.#shutdown.signal)
      .catch(() => 'unavailable');
    if (this.#closed) throw new Fault('request_cancelled');
    this.#save = ['pending', 'changed', 'saved'].includes(disk) ? disk : 'unavailable';
    if (this.#save !== 'saved') this.#error = 'save_' + this.#save;
    this.#update(this.#save === 'saved' ? 'passed' : 'unverified');
  }
  revoke() {
    if (this.#closed) return;
    this.#closed = true;
    this.#shutdown.abort();
    if (this.#binding && this.#release === 'none' && this.#lease) this.#release = 'revoked';
    if (this.#binding && (activeStates as readonly string[]).includes(this.#state)) {
      this.#state = this.#receipt === 'applied' ? 'unverified' : 'cancelled';
      this.#error = 'request_cancelled';
    }
    clearTimeout(this.#expiryTimer);
    this.#stop.abort();
    this.#computer.revoke();
  }
}
