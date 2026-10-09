/**
 * Env of the CMS / media / preview specs, set before anything reads env(): a fixed test ECMS_SECRET_KEY (32 bytes of
 * 0x07 — a test value, never a deployment's) and a temporary FILES_DIR. Import it FIRST (before platform-test-db).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../core/test-env.js';

export const TEST_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.ECMS_SECRET_KEY = TEST_SECRET_KEY;

export const TEST_FILES_DIR = mkdtempSync(join(tmpdir(), 'ecms-media-test-'));
process.env.FILES_DIR = TEST_FILES_DIR;

export function removeTestFilesDir(): void {
  rmSync(TEST_FILES_DIR, { recursive: true, force: true });
}
