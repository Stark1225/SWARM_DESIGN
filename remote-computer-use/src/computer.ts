import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Receipts } from './receipts.ts';
import { Fault } from './errors.ts';
import {
  actionSchema,
  targetSchema,
  type WindowTarget,
  NativeDesktop,
  type Desktop,
  type Frame,
} from './native.ts';

const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/);
const lease_id = z.uuid();
const targetName = z
  .string()
  .max(256)
  .regex(/^[A-Za-z0-9.:-]+$/);
const binding = { env_id: name, run_id: name, thread_id: name };
export const inputs = {
  identify: z.strictObject({}),
  acquire: z.strictObject({
    ...binding,
    target: targetName.optional(),
    observe_first: z.boolean().optional(),
  }),
  resume: z.strictObject({ ...binding, target: targetName, lease_id }),
  observe: z.strictObject({ lease_id }),
  act: z.strictObject({ lease_id, frame_id: z.uuid(), action_id: name, action: actionSchema }),
  receipt: z.strictObject({ lease_id, action_id: name }),
  release: z.strictObject({ lease_id }),
};
export type Operation = keyof typeof inputs;
export type ActRequest = z.infer<typeof inputs.act>;
export type Binding = z.infer<typeof inputs.acquire>;

export type Approve = (
  intent: Readonly<ActRequest & Binding>,
  signal: AbortSignal,
  png: string,
) => Promise<boolean>;

export type PrepareInput = (target: WindowTarget, signal: AbortSignal) => Promise<boolean>;

// Cancel either local prompt even if a custom handler ignores the signal.
function localDecision(signal: AbortSignal, prompt: () => Promise<boolean>) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    function finish(value: boolean) {
      signal.removeEventListener('abort', cancel);
      resolve(value);
    }
    function cancel() {
      finish(false);
    }
    signal.addEventListener('abort', cancel, { once: true });
    try {
      void prompt().then(finish, cancel);
    } catch {
      cancel();
    }
  });
}

export interface ComputerOptions {
  envId: string;
  backend: 'demo' | 'macos';
  target?: WindowTarget;
  ttlMs?: number;
  deadline?: number;
  maxActions?: number;
  approve?: Approve;
  prepareInput?: PrepareInput;
}

export function checked<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Fault('invalid_input', 400);
  return parsed.data;
}

type Lease = Binding & {
  lease_id: string;
  expires_at: number;
  timer: NodeJS.Timeout;
  desktop?: Desktop;
  busy: boolean;
  awaitingResume: boolean;
  needsFocus: boolean;
  remaining: number;
  abort: AbortController;
  frame?: Pick<Frame, 'frame_id' | 'width' | 'height' | 'png_base64'>;
};

export class Computer {
  readonly #config: ComputerOptions;
  readonly #target: string;
  readonly #ttl: number;
  readonly #maxActions: number;
  readonly #receipts = new Receipts();
  #lease?: Lease;
  #observations = 0;

  readonly #open: () => Desktop;

  constructor(config: ComputerOptions, open?: () => Desktop) {
    checked(name, config.envId);
    const target = config.backend === 'macos' ? checked(targetSchema, config.target) : undefined;
    this.#target = target
      ? [target.bundleId, target.pid, target.windowId].join(':')
      : 'demo-counter';
    this.#config = config;
    this.#open = open ?? (() => new NativeDesktop(config.backend, target));
    this.#maxActions = checked(
      z.int().min(0).max(100),
      config.maxActions ?? (config.backend === 'demo' ? 1 : 0),
    );
    if (config.backend === 'macos' && this.#maxActions && !config.approve) {
      throw Error('A real window requires local approval for each action.');
    }
    this.#ttl = checked(z.int().min(1).max(600000), config.ttlMs ?? 180000);
  }

  // A window pairing owns one Computer for one lease. This is never an HTTP/MCP operation.
  localSummary() {
    return { observations: this.#observations, ...this.#receipts.localSummary() };
  }

  async call(
    op: Operation,
    params: unknown,
    caller?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (caller?.aborted) throw new Fault('request_cancelled');
    this.#expire();
    switch (op) {
      case 'identify':
        checked(inputs.identify, params);
        return {
          version: '1',
          env_id: this.#config.envId,
          backend: this.#config.backend,
          target: this.#target,
          ttl_ms: this.#ttl,
          input_policy: !this.#maxActions
            ? 'read_only'
            : this.#config.approve
              ? 'confirm_each'
              : 'demo_auto',
          max_actions: this.#maxActions,
          actions: this.#maxActions ? ['click', 'set_text'] : [],
        };
      case 'acquire':
        return this.#acquire(checked(inputs.acquire, params));
      case 'resume': {
        const request = checked(inputs.resume, params);
        const lease = this.#active(request.lease_id);
        if (
          lease.env_id !== request.env_id ||
          lease.run_id !== request.run_id ||
          lease.thread_id !== request.thread_id ||
          lease.target !== request.target
        ) {
          throw new Fault('binding_mismatch');
        }
        if (lease.busy) throw new Fault('busy');
        if (lease.awaitingResume && !lease.frame) throw new Fault('observation_required');
        // Do not refresh the deadline or budget. A retained image cannot authorize new input.
        lease.awaitingResume = false;
        lease.needsFocus =
          this.#config.backend === 'macos' && !!this.#config.prepareInput && lease.remaining > 0;
        lease.frame = undefined;
        return { ...request, expires_at: lease.expires_at, remaining_actions: lease.remaining };
      }
      case 'observe': {
        const lease = this.#active(checked(inputs.observe, params).lease_id);
        if (lease.busy) throw new Fault('busy');
        lease.busy = true;
        lease.frame = undefined;
        try {
          const desktop = (lease.desktop ??= this.#open());
          const image = await this.#capture(lease, desktop, caller);
          this.#active(lease.lease_id);
          if (image.target !== this.#target) {
            this.revoke();
            throw new Fault('window_mismatch');
          }
          if (caller?.aborted) throw new Fault('request_cancelled');
          lease.needsFocus = false;
          const { frame_id, width, height } = image;
          // Keep only the current operator preview, never the image in a receipt.
          lease.frame = {
            frame_id,
            width,
            height,
            png_base64: this.#config.approve ? image.png_base64 : '',
          };
          this.#observations++;
          return image;
        } finally {
          lease.busy = false;
        }
      }
      case 'act':
        return this.#act(checked(inputs.act, params), caller);
      case 'receipt':
        return this.#receipts.lookup(checked(inputs.receipt, params));
      case 'release':
        this.#active(checked(inputs.release, params).lease_id);
        this.revoke();
        return { status: 'released' };
    }
  }

  async #capture(lease: Lease, desktop: Desktop, caller?: AbortSignal) {
    const { prepareInput, target } = this.#config;
    if (!lease.needsFocus || !prepareInput || !target) return desktop.observe();
    try {
      return await desktop.observe(true);
    } catch (err) {
      if (!(err instanceof Fault) || err.message !== 'not_foreground') throw err;
    }
    // Keep the old frame invalid while the operator brings the exact window back.
    const signal = AbortSignal.any([
      lease.abort.signal,
      AbortSignal.timeout(28000),
      ...(caller ? [caller] : []),
    ]);
    const ready = await localDecision(signal, () => prepareInput(target, signal));
    this.#active(lease.lease_id);
    if (caller?.aborted) throw new Fault('request_cancelled');
    if (!ready || signal.aborted) throw new Fault('not_foreground');
    // A notice cannot approve input or relax the driver's foreground check.
    return desktop.observe(true);
  }

  async #act(request: ActRequest, caller?: AbortSignal) {
    const { lease_id, frame_id, action } = request;
    const lease = this.#active(lease_id);
    const replay = this.#receipts.replay(request);
    if (replay) return replay;
    if (lease.busy) throw new Fault('busy');
    if (lease.awaitingResume) throw new Fault('resume_required');
    if (!lease.frame || !lease.desktop || lease.frame.frame_id !== frame_id) {
      throw new Fault('stale_frame');
    }
    if (action.x >= lease.frame.width || action.y >= lease.frame.height) {
      throw new Fault('out_of_bounds', 400);
    }
    if (!this.#maxActions) throw new Fault('read_only', 403);
    if (!lease.remaining) throw new Fault('action_limit', 403);
    // Reserve synchronously before sending input to the OS. Retries cannot cross this point.
    const preview = lease.frame.png_base64;
    const entry = this.#receipts.begin(request);
    lease.busy = true;
    lease.frame = undefined;
    let dispatched = false;
    try {
      if (this.#config.backend === 'macos') {
        // Before asking the operator, verify the exact foreground control and pixels.
        // Rejections here consume the stale frame, but not a local approval attempt.
        await lease.desktop.preflight(frame_id, action, lease.expires_at);
        this.#active(lease_id);
        if (caller?.aborted) throw new Fault('request_cancelled');
      }
      lease.remaining--;
      const { approve } = this.#config;
      if (approve) {
        const { env_id, run_id, thread_id, target } = lease;
        const signal = AbortSignal.any([
          lease.abort.signal,
          AbortSignal.timeout(30000),
          ...(caller ? [caller] : []),
        ]);
        const allowed = await localDecision(signal, () =>
          approve({ env_id, run_id, thread_id, target, ...request }, signal, preview),
        );
        this.#active(lease_id);
        if (caller?.aborted) throw new Fault('request_cancelled');
        if (!allowed || signal.aborted) throw new Fault('approval_denied', 403);
      }
      // Once dispatched, finish recording the result even if the requester leaves.
      dispatched = true;
      const result = await lease.desktop.act(frame_id, action, lease.expires_at);
      Object.assign(entry.body, result, { status: 'applied' });
      return entry.body;
    } catch (e) {
      const refused =
        e instanceof Fault &&
        (!dispatched ||
          [
            'desktop_locked',
            'not_foreground',
            'target_obstructed',
            'window_mismatch',
            'target_unavailable',
            'focus_changed',
            'accessibility_required',
            'screen_recording_required',
            'capture_failed',
            'request_cancelled',
            'approval_denied',
            'invalid_input',
            'unsupported_control',
            'document_scope',
            'document_changed',
            'lease_gone',
            'stale_frame',
          ].includes(e.message));
      entry.fault = refused ? e : new Fault('outcome_unknown', 503);
      entry.body.status = refused ? 'rejected' : 'unknown';
      entry.body.error = entry.fault.message;
      if (!refused && this.#lease === lease) this.revoke();
      throw entry.fault;
    } finally {
      lease.busy = false;
    }
  }

  #acquire(binding: Binding) {
    if (binding.env_id !== this.#config.envId) throw new Fault('wrong_environment');
    if ((binding.target ?? 'demo-counter') !== this.#target) throw new Fault('wrong_target');
    if (this.#lease) throw new Fault('busy');
    const now = Date.now();
    const expires_at = Math.min(now + this.#ttl, this.#config.deadline ?? Infinity);
    if (!(expires_at > now)) throw new Fault('lease_gone', 410);
    const grant = {
      ...binding,
      target: this.#target,
      lease_id: randomUUID(),
      expires_at,
    };
    const timer = setTimeout(() => {
      if (this.#lease?.lease_id === grant.lease_id) this.revoke();
    }, expires_at - now).unref();
    this.#lease = {
      ...grant,
      timer,
      busy: false,
      awaitingResume: binding.observe_first === true,
      needsFocus: false,
      // Keep v2's two-action pairing envelope. A pinned document allows one approval.
      remaining: this.#config.target?.document ? Math.min(1, this.#maxActions) : this.#maxActions,
      abort: new AbortController(),
    };
    return grant;
  }

  #active(id: string) {
    this.#expire();
    if (this.#lease?.lease_id !== id) throw new Fault('lease_gone', 410);
    return this.#lease;
  }

  #expire() {
    if (this.#lease && Date.now() >= this.#lease.expires_at) this.revoke();
  }

  revoke() {
    if (!this.#lease) return;
    this.#lease.abort.abort();
    clearTimeout(this.#lease.timer);
    this.#lease.desktop?.close();
    this.#lease = undefined;
  }
}
