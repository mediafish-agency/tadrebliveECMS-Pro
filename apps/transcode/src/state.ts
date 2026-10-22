/**
 * `/run/ecms-transcode/state.json` (docs/PHASE9-LMS-PLAN.md §5.6): what the worker is doing, for scripts/deploy.sh (it
 * waits for `"state":"paused"` after dropping the pause flag), scripts/deploy-transcode.sh (it restarts only while
 * `"job":null`) and humans. Written atomically (a temp file renamed), only when something changes or every 30 s.
 */
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Rendition, Stage } from './protocol.js';

export interface WorkerState {
  v: 1;
  pid: number;
  version: string;
  /** idle | working | paused (learning_workers.state's words); stopped = the process ended cleanly */
  state: 'idle' | 'working' | 'paused' | 'stopped';
  job: number | null;
  stage: Stage | null;
  rendition: Rendition | null;
  progress: number | null;
  pauseReason: string | null;
  /** the reasons, all of them */
  reasons: string[];
  draining: boolean;
  since: string;
  at: string;
}

export class StateFile {
  private last = '';
  private lastAt = 0;

  constructor(private readonly dir: string) {}

  /** Writes when the content changed, or 30 s after the last write (a liveness mark). Never throws. */
  async write(s: Omit<WorkerState, 'at'>, force = false): Promise<void> {
    const key = JSON.stringify(s);
    const now = Date.now();
    if (!force && key === this.last && now - this.lastAt < 30_000) return;
    this.last = key;
    this.lastAt = now;
    const path = join(this.dir, 'state.json');
    const tmp = `${path}.${process.pid}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify({ ...s, at: new Date(now).toISOString() })}\n`, { mode: 0o644 });
      await rename(tmp, path);
    } catch {
      /* no runtime directory (a bench, a dev run): nothing to tell */
    }
  }
}
