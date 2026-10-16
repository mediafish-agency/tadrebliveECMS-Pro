/**
 * OWNER: M1. The Meta core's API for the other work packages (M2 sending, C1 chat, P retention) — import from here only.
 *
 *   sending     waOutbox.queueMessage / waOutbox.enqueue / waOutbox.cancel (the outbox, idempotent by idemKey, inside the
 *               caller's transaction), waReady (per-kind send modes now: active + approved + not locked + under the cap),
 *               waSendNow (one synchronous send: M2's OTP), sendWaReadReceipt (C1);
 *   inbound     registerWaInboundSink / storeInboundMessage / WaInboundSink (the processor hands every inbound message to
 *               the sink in its transaction; the default stores the inbox rows), onWaCoreEvent (after-commit events:
 *               inbound, status, media — C1's `chat` emits);
 *   media       downloadWaMedia (inbound → private storage), uploadWaMedia (outbound → Meta), sniffMedia (the allow-list);
 *   config      onWaConfigChanged (after any connection / template change), centerCredentials / byoCredentialsSource;
 *   worker      drainWaCenter / waWake (tests and diagnostics).
 */
export { waGraph, WaGraphClient, type WaGraphError, type WaGraphResult } from './graph.js';
export { byoCredentialsSource, centerCredentials, type CredsCheck } from './wa-creds.js';
export { drainWaCenter, hasWaWork, registerWaPreSend, type WaDrainOptions, type WaDrainResult, type WaPreSend, type WaPreSendResult } from './wa-drain.js';
export {
  defaultInboundSink, inboundShape, isOptOutKeyword, registerWaInboundSink, storeInboundMessage, waInboundSink, type WaInboundMessage, type WaInboundSink,
  type WaInboundStored,
} from './wa-inbound.js';
export { emitWaCoreEvents, onWaConfigChanged, onWaCoreEvent, waConfigChanged, type WaCoreEvent, type WaCoreListener } from './wa-listeners.js';
export { downloadWaMedia, sniffMedia, uploadWaMedia, type SniffedType, type WaMediaOutcome, type WaUploadInput, type WaUploadResult } from './wa-media.js';
export { WA_SETTINGS_LINK, waNotify } from './wa-notify.js';
export {
  waOutbox, type WaAltMessage, type WaEnqueueInput, type WaEnqueueResult, type WaGraphMessage, type WaOutboxPurpose, type WaQueueMessageInput,
  type WaQueueMessageResult,
} from './wa-outbox.js';
export { pauseWa, unpauseWa } from './wa-pause.js';
export { sendWaReadReceipt, waReady, waSendNow, type WaDirectSend, type WaDirectSendResult, type WaReadiness } from './wa-send-direct.js';
export { waSentToday } from './wa-sql.js';
export { waWake } from './wa-wake.js';
