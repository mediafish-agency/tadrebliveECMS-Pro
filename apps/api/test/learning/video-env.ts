/**
 * The video specs' env (L-V1): import FIRST (before ../portal/fixtures.js), so the values are in place before anything
 * reads config/env.ts (env() is parsed once). A fixed worker token (its sha256 configured), a KEK for the content keys
 * and the tickets, the console host.
 */
import { createHash } from 'node:crypto';
import '../core/test-env.js';

/** The worker token the specs send (32 bytes, base64url). */
export const VIDEO_WORKER_TOKEN = 'dGVzdC13b3JrZXItdG9rZW4tMzItYnl0ZXMtLS0tLS0';
process.env['LEARN_WORKER_TOKEN_SHA256'] = createHash('sha256').update(VIDEO_WORKER_TOKEN, 'utf8').digest('hex');
/** base64 of 32 bytes: the KEK (secret-box.ts) and K_play's input */
process.env['ECMS_SECRET_KEY'] ??= Buffer.alloc(32, 7).toString('base64');
