import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { Fault } from './errors.ts';

export const targetSchema = z
  .strictObject({
    bundleId: z
      .string()
      .max(180)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/),
    pid: z.int().min(1).max(2147483647),
    windowId: z.int().min(1).max(4294967295),
    // Host-only marker. The filename can appear in the authorized PNG, not the pairing data.
    document: z
      .string()
      .regex(/^SWARM-[A-F0-9]{12}\.txt$/)
      .optional(),
  })
  .refine((t) => t.document === undefined || t.bundleId === 'com.apple.TextEdit');
export type WindowTarget = z.infer<typeof targetSchema>;

export const frame = z.strictObject({
  frame_id: z.uuid(),
  target: z.string().max(256),
  width: z.int().min(1).max(8192),
  height: z.int().min(1).max(8192),
  png_base64: z.string().max(12 * 1024 * 1024),
  demo: z
    .strictObject({
      count: z.int().nonnegative(),
      text: z.string(),
      challenge: z.string().nullable(),
      receipt: z.string().nullable(),
    })
    .optional(),
});
export type Frame = z.infer<typeof frame>;

const point = { x: z.int().nonnegative(), y: z.int().nonnegative() };
export const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('click'), ...point }),
  z.strictObject({
    type: z.literal('set_text'),
    ...point,
    text: z
      .string()
      .max(512)
      .regex(/^[^\u0000-\u001f\u007f]*$/u),
  }),
]);
export type Action = z.infer<typeof actionSchema>;
const result = z.strictObject({ application_receipt: z.string().max(64).optional() });

export interface Desktop {
  observe(requireFocus?: boolean): Promise<Frame>;
  preflight(frame: string, action: Action, expiry: number): Promise<void>;
  act(frame: string, action: Action, expiry: number): Promise<z.infer<typeof result>>;
  close(): void;
}

const binary = fileURLToPath(new URL('../.build/rcu-driver', import.meta.url));

/** One isolated child per lease. Never restart into a different window after a fault. */
export class NativeDesktop implements Desktop {
  readonly #child: ChildProcessWithoutNullStreams;
  #closed = false;
  #next?: (data?: string) => void;

  constructor(backend: 'demo' | 'macos', target?: WindowTarget) {
    const args = [backend as string];
    if (backend === 'macos') {
      if (!target) throw new Fault('target_unavailable');
      const checked = targetSchema.parse(target);
      if (checked.document) {
        args[0] = 'textedit';
        args.push(checked.document, String(checked.pid), String(checked.windowId));
      } else args.push(checked.bundleId, String(checked.pid), String(checked.windowId));
    }
    const child = (this.#child = spawn(binary, args, {
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['pipe', 'pipe', 'pipe'],
    }));
    child.once('error', () => this.close());
    child.once('close', () => this.close());
    child.stdin.on('error', () => this.close());
    child.stderr.resume(); // Never expose native diagnostics or window content to clients.
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => this.#next?.(line));
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#next?.();
    this.#child.stdin.end();
    this.#child.kill();
  }

  async #send(message: object) {
    if (this.#closed) throw new Fault('driver_unavailable', 503);
    if (this.#next) throw new Fault('busy');
    const line = await new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => this.close(), 10000);
      this.#next = (response) => {
        clearTimeout(timer);
        this.#next = undefined;
        resolve(response);
      };
      this.#child.stdin.write(JSON.stringify(message) + '\n');
    });
    if (!line) throw new Fault('driver_unavailable', 503);
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      throw new Fault('invalid_driver_response', 502);
    }
    if (typeof data?.error === 'string') throw new Fault(data.error);
    return data;
  }

  async preflight(frame_id: string, action: Action, expires_at: number) {
    const reply = await this.#send({ op: 'preflight', frame_id, action, expires_at });
    if (reply?.ready !== true) throw new Fault('invalid_driver_response', 502);
  }

  async act(frame_id: string, action: Action, expires_at: number) {
    const response = await this.#send({ op: 'act', frame_id, action, expires_at });
    return result.parse(response);
  }

  async observe(requireFocus = false) {
    const value = frame.safeParse(
      await this.#send({ op: requireFocus ? 'observe-focused' : 'observe' }),
    );
    if (!value.success) throw new Fault('invalid_driver_response', 502);
    return value.data;
  }
}
