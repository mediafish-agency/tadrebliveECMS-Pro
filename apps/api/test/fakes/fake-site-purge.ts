/**
 * A loopback stand-in for ecms-site's POST /__site/purge (cms/site-purge.ts sends the purges there while it runs):
 * records each purge with the scope's COMMITTED epoch at the moment it arrived (read by the caller on another
 * session), which proves the purge left after the writing transaction's commit. For the specs of writers that bump the
 * site epoch outside the CMS (plans, platform settings); the CMS specs have their own (test/cms/fixtures.ts fakeSite).
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';

export interface PurgeRecord {
  scope: string;
  epoch: number;
  committedEpoch: number;
}

export interface SitePurgeRecorder {
  seen: PurgeRecord[];
  /** resolves once `count` purges arrived (rejects after `ms`) */
  waitFor(count: number, ms?: number): Promise<void>;
  close(): Promise<void>;
}

export async function recordSitePurges(committedEpoch: (scope: string) => Promise<number>): Promise<SitePurgeRecorder> {
  const seen: PurgeRecord[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      void (async () => {
        const { scope, epoch } = JSON.parse(body) as { scope: string; epoch: number };
        seen.push({ scope, epoch, committedEpoch: await committedEpoch(scope) });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, epoch }));
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  setPurgeTargetForTests({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/__site/purge`, key: 'test-site-key' });
  return {
    seen,
    async waitFor(count, ms = 3_000) {
      const until = Date.now() + ms;
      while (seen.length < count) {
        if (Date.now() > until) throw new Error(`expected ${count} purge(s), got ${seen.length}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    close: () => new Promise<void>((resolve) => {
      setPurgeTargetForTests(undefined);
      server.close(() => resolve());
    }),
  };
}
