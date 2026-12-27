import { createHash } from 'node:crypto';
import { Fault } from './errors.ts';
import type { ActRequest } from './computer.ts';

type Key = Pick<ActRequest, 'lease_id' | 'action_id'>;
type Receipt = {
  action_id: string;
  frame_id: string;
  status: 'processing' | 'applied' | 'rejected' | 'unknown';
  application_receipt?: string;
  error?: string;
};
type Entry = {
  fingerprint: string;
  body: Receipt;
  until: number;
  fault?: Fault;
  // Local bookkeeping only. Neither field is part of the remote receipt.
  kind: ActRequest['action']['type'];
  queriedApplied: boolean;
};

function key(request: Key) {
  return request.lease_id + '/' + request.action_id;
}

// Validated fields have a canonical order. Never keep the typed text in receipts.
function fingerprint({ frame_id, action }: ActRequest) {
  return createHash('sha256')
    .update(JSON.stringify([frame_id, action]))
    .digest('hex');
}

/** Entries outlive all possible leases (10 minutes). Reject new actions instead of evicting live entries. */
export class Receipts {
  readonly #entries = new Map<string, Entry>();

  lookup(input: Key) {
    const entry = this.#entries.get(key(input));
    if (entry && entry.until > Date.now()) {
      if (entry.body.status === 'applied') entry.queriedApplied = true;
      return entry.body;
    }
    throw new Fault('receipt_missing', 404);
  }

  // Count ledger entries, never calls. Replays and repeated lookups reuse the same entry.
  localSummary() {
    const totals = {
      writes: 0,
      clicks: 0,
      queriedApplied: 0,
      rejected: 0,
      unknown: 0,
      processing: 0,
    };
    for (const { body, kind, queriedApplied } of this.#entries.values()) {
      if (body.status !== 'applied') {
        totals[body.status]++;
        continue;
      }
      if (kind === 'set_text') totals.writes++;
      else totals.clicks++;
      if (queriedApplied) totals.queriedApplied++;
    }
    return totals;
  }

  replay(input: ActRequest) {
    const existing = this.#entries.get(key(input));
    if (!existing) return;
    if (existing.fingerprint !== fingerprint(input)) throw new Fault('action_id_conflict');
    if (existing.fault) throw existing.fault;
    return existing.body;
  }

  begin(input: ActRequest): Entry {
    const now = Date.now();
    for (const [k, v] of this.#entries) {
      if (v.until > now) break;
      this.#entries.delete(k);
    }
    if (this.#entries.size >= 2048) throw new Fault('receipt_capacity', 503);
    const entry: Entry = {
      fingerprint: fingerprint(input),
      kind: input.action.type,
      queriedApplied: false,
      until: now + 900000,
      body: { action_id: input.action_id, frame_id: input.frame_id, status: 'processing' },
    };
    this.#entries.set(key(input), entry);
    return entry;
  }
}
