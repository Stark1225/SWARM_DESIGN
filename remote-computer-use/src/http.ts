import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { handleMcp, routesFor } from './mcp.ts';
import { Fault } from './errors.ts';
import type { DocumentTask } from './task.ts';
import { Computer, type ComputerOptions, type Operation } from './computer.ts';

export interface HostOptions extends ComputerOptions {
  port: number;
  token: string;
}

function send(res: ServerResponse, status: number, value: unknown) {
  if (res.destroyed || res.writableEnded || res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function authenticated(req: IncomingMessage, token: string) {
  const expected = Buffer.from('Bearer ' + token);
  const provided = Buffer.from(req.headers.authorization ?? '');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new Fault('json_required', 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 32768) throw new Fault('body_too_large', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new Fault('invalid_json', 400);
  }
}

export interface Endpoint {
  call(
    op: Operation,
    params: unknown,
    caller: AbortSignal,
    via: 'http' | 'mcp',
  ): Promise<Record<string, unknown>>;
  revoke(): void;
}

export async function listen(options: HostOptions) {
  return serve(options, new Computer(options));
}

export async function serve(
  options: Pick<HostOptions, 'port' | 'token'>,
  computer: Endpoint | DocumentTask,
) {
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(options.token)) throw Error('Invalid computer credential');
  const routes = routesFor(computer);
  let closing = false;
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (
      req.headers.origin !== undefined ||
      !/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(req.headers.host ?? '')
    ) {
      return send(res, 403, { error: 'invalid_origin' });
    }
    if (!authenticated(req, options.token)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return send(res, 401, { error: 'unauthorized' });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
    const caller = new AbortController();
    res.once('close', () => {
      if (!res.writableFinished) caller.abort();
    });
    try {
      if (req.url === '/mcp') {
        const body = await readJson(req);
        if (closing || caller.signal.aborted) return res.destroy();
        return await handleMcp(routes, req, res, body, caller.signal);
      }
      const route = routes.get(req.url ?? '');
      if (!route) throw new Fault('not_found', 404);
      const params = await readJson(req);
      if (closing || caller.signal.aborted) return res.destroy();
      send(res, 200, await route.call(params, caller.signal, 'http'));
    } catch (e) {
      if (e instanceof Fault) return send(res, e.status, { error: e.message });
      send(res, 500, { error: 'internal_error' });
    }
  });
  server.listen(options.port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No TCP address');
  return {
    url: 'http://127.0.0.1:' + address.port,
    revoke: () => computer.revoke(),
    close: (drain = false) =>
      new Promise<void>((resolve) => {
        closing = true;
        computer.revoke();
        // Let the last MCP release response finish when a bounded acceptance run exits.
        const timer = drain
          ? setTimeout(() => server.closeAllConnections(), 1500).unref()
          : undefined;
        server.close(() => {
          clearTimeout(timer);
          resolve();
        });
        if (!drain) server.closeAllConnections();
      }),
  };
}
