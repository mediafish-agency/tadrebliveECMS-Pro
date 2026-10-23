/**
 * OWNER: player-embeds (Phase 9b) — the L-DRM player branch, INERT as shipped (CONTRACTS «Phase 9b — step 0»: the API
 * sends `PlayStart.drm` only when LEARN_DRM_SYSTEMS lists a system, and it stays unset until the Google / Microsoft /
 * Apple agreements; docs/PHASE9-LMS-PLAN.md §6.9 step 4). Shaka Player 5.2.12 (pinned at step 0) plays the session's
 * DRM manifest; its license requests go to the session's license route with the learner's bearer (same-origin `/api/`
 * only), the manifest and segments as they come. A chunk of its own, imported only when a start answers `drm` — never
 * in P2 / P3 as shipped. The watermark, beats, takeover and tamper checks stay the core's.
 */
import type { LrnDrmEngine } from '@ecms/client/learn/player-core';
import { isSameOriginApi } from '@ecms/client/learn/player-config';

const KEY_SYSTEMS = { widevine: 'com.widevine.alpha', playready: 'com.microsoft.playready', fairplay: 'com.apple.fps' } as const;

/** The part of Shaka the branch uses (typed loosely: the compiled build's Closure types are wide). */
interface ShakaLike {
  polyfill: { installAll(): void };
  Player: { new (): ShakaPlayer; isBrowserSupported(): boolean };
}
interface ShakaPlayer {
  attach(video: HTMLMediaElement): Promise<void>;
  configure(config: Record<string, unknown>): boolean;
  getNetworkingEngine(): { registerRequestFilter(filter: (type: unknown, request: { uris: string[]; headers: Record<string, string> }) => void): void } | null;
  load(uri: string, startTime?: number | null): Promise<void>;
  destroy(): Promise<void>;
}

export async function loadShakaDrm(): Promise<LrnDrmEngine> {
  const mod = (await import('shaka-player/dist/shaka-player.compiled.js')) as unknown as { default?: ShakaLike } & ShakaLike;
  const shaka = mod.default ?? mod;
  shaka.polyfill.installAll();
  return {
    async attach(video, drm, o) {
      if (!shaka.Player.isBrowserSupported()) throw new Error('drm_unsupported');
      const player = new shaka.Player();
      await player.attach(video);
      const keySystem = KEY_SYSTEMS[drm.system];
      player.configure({
        drm: {
          servers: { [keySystem]: drm.licenseUrl },
          ...(drm.certificateUrl ? { advanced: { [keySystem]: { serverCertificateUri: drm.certificateUrl } } } : {}),
        },
        // S3's bound, as hls.js's: never the whole lecture ahead
        streaming: { bufferingGoal: 30, rebufferingGoal: 2, bufferBehind: 30 },
      });
      player.getNetworkingEngine()?.registerRequestFilter((_type, request) => {
        if (!request.uris.every((u) => isSameOriginApi(u, o.origin))) return;
        const token = o.bearer();
        if (token) request.headers['Authorization'] = `Bearer ${token}`;
      });
      await player.load(drm.manifestUrl, o.startPosition || null);
      return { destroy: () => void player.destroy().catch(() => undefined) };
    },
  };
}
