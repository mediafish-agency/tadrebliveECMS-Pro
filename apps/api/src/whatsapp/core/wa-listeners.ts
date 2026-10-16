/**
 * OWNER: M1. In-process listeners of the Meta core (no imports of the other work packages: they register here).
 *
 *   onWaConfigChanged   a center's connection or templates changed (save, test, pause / un-pause, disconnect, a template
 *                       status): WaCoreModule registers OTP_CENTER_ROUTE.invalidate (M2's provider) when it exists; the
 *                       webhook route cache drops the center too.
 *   onWaCoreEvent       a stored inbound message or a status change of a message (after its transaction committed): C1
 *                       registers its `chat` SSE emits here. M1 itself sends the `wa_status` hub event.
 * Listeners never throw into the core (a failure is logged).
 */
import { Logger } from '@nestjs/common';
import type { WaMessageStatus } from '@ecms/shared';

const log = new Logger('WaListeners');

export type WaConfigListener = (tenantId: number) => void;
const configListeners = new Set<WaConfigListener>();

/** Register a listener of configuration changes; returns the unregister function. */
export function onWaConfigChanged(fn: WaConfigListener): () => void {
  configListeners.add(fn);
  return () => configListeners.delete(fn);
}

/** Tell every listener that a center's configuration changed (call after the commit). */
export function waConfigChanged(tenantId: number): void {
  for (const fn of configListeners) {
    try {
      fn(tenantId);
    } catch (e) {
      log.warn({ msg: 'whatsapp config listener failed', err: e instanceof Error ? e.message : String(e) });
    }
  }
}

export type WaCoreEvent =
  /** an inbound message was stored (a new conversation or an existing one) */
  | { type: 'inbound'; tenantId: number; conversationId: number; messageId: number; kind: string }
  /** an inbound reaction / a status moved the shown state of a message */
  | { type: 'status'; tenantId: number; conversationId: number; messageId: number; status: WaMessageStatus }
  /** an inbound media object was stored (or gave up) */
  | { type: 'media'; tenantId: number; conversationId: number; mediaId: number; status: string };

export type WaCoreListener = (e: WaCoreEvent) => void;
const coreListeners = new Set<WaCoreListener>();

/** C1's registration of the inbox emits; returns the unregister function. */
export function onWaCoreEvent(fn: WaCoreListener): () => void {
  coreListeners.add(fn);
  return () => coreListeners.delete(fn);
}

/** Emit core events (after the commit). */
export function emitWaCoreEvents(events: readonly WaCoreEvent[]): void {
  for (const e of events) {
    for (const fn of coreListeners) {
      try {
        fn(e);
      } catch (err) {
        log.warn({ msg: 'whatsapp core listener failed', type: e.type, err: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}
