import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LrnSettingsDto } from '@ecms/shared';
import { clockText, normalizeWmCode, videoRefusal, videoSettingsForm, videoSettingsWrite, videoStateView, watermarkText } from './video-model';

/** OWNER: video-core (Phase 9b). The staff video screens' pure rules. */
describe('the video state line', () => {
  const base = { stage: null, progress: null, queuePosition: null, etaSec: null, failure: null };
  it('waiting and why; queued with its place and ETA; the worker\'s stage with its percent; failed; ready', () => {
    expect(videoStateView({ ...base, status: 'uploaded', stage: 'budget' })).toMatchObject({ key: 'video.wait.budget', tone: 'warn' });
    expect(videoStateView({ ...base, status: 'uploaded', stage: 'full' }).key).toBe('video.wait.full');
    expect(videoStateView({ ...base, status: 'uploaded', stage: 'queued' }).key).toBe('video.wait.waiting');
    expect(videoStateView({ ...base, status: 'queued', queuePosition: 2, etaSec: 2 * 3600 + 1800 })).toMatchObject({ key: 'video.state.queued', place: 2, eta: { key: 'video.etaHours', n: 2.5 } });
    expect(videoStateView({ ...base, status: 'queued', etaSec: 125 }).eta).toEqual({ key: 'video.etaMinutes', n: 3 });
    expect(videoStateView({ ...base, status: 'processing', stage: 'encode', progress: 0.426 })).toMatchObject({ key: 'video.stage.encode', percent: 43 });
    expect(videoStateView({ ...base, status: 'processing', stage: 'weird' }).key).toBe('video.stage.download');
    expect(videoStateView({ ...base, status: 'failed', failure: 'encode' })).toMatchObject({ key: 'video.state.failed', tone: 'bad' });
    expect(videoStateView({ ...base, status: 'ready' })).toMatchObject({ key: 'video.state.ready', tone: 'good' });
  });
});

describe('the protected-video settings', () => {
  const dto = { deviceLimit: 2, concurrentStreams: 1, watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, keepSourceDays: 30, nativeHls: true, video1080p: false } as unknown as LrnSettingsDto;
  it('only what changed; numbers clamped; the fields in their canonical order', () => {
    const saved = videoSettingsForm(dto);
    expect(videoSettingsWrite(saved, saved)).toEqual({});
    expect(videoSettingsWrite(saved, { ...saved, deviceLimit: 9, video1080p: true })).toEqual({ deviceLimit: 5, video1080p: true });
    expect(videoSettingsWrite(saved, { ...saved, fields: ['time', 'code'], opacity: 0.5 })).toEqual({ watermark: { fields: ['code', 'time'], opacity: 0.35 } });
    expect(videoSettingsWrite(saved, { ...saved, fields: ['time', 'session', 'code', 'first_name'] })).toEqual({});
    expect(videoSettingsWrite(saved, { ...saved, keepSourceDays: -3, concurrentStreams: Number.NaN })).toEqual({ keepSourceDays: 0 });
  });
});

describe('small helpers', () => {
  it('the session code as typed; the watermark\'s {time}; video files', () => {
    expect(normalizeWmCode(' ab-c2 34x ')).toBe('ABC234X');
    expect(clockText(new Date(2026, 9, 22, 7, 5))).toBe('07:05');
    expect(watermarkText(['منى', 'ABC234 · {time}'], new Date(2026, 9, 22, 19, 41))).toEqual(['منى', 'ABC234 · 19:41']);
    expect(videoRefusal(new File([''], 'lecture.MP4'))).toBeNull();
    expect(videoRefusal(new File([''], 'x.bin', { type: 'video/webm' }))).toBeNull();
    expect(videoRefusal(new File([''], 'notes.pdf', { type: 'application/pdf' }))).toBe('not_video');
  });
});

describe('the video screens\' texts (learning and platform scopes)', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const load = (scope: string, lang: string) => JSON.parse(readFileSync(resolve(HERE, `../../../../public/i18n/${scope}/${lang}.json`), 'utf8')) as Record<string, unknown>;
  const keys = (o: unknown, prefix = ''): string[] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  it('Arabic and English have the same keys; every literal key the screens use exists', () => {
    for (const [scope, part] of [['learning', 'video'], ['learning', 'security'], ['platform', 'learning']] as const) {
      const ar = keys((load(scope, 'ar') as Record<string, unknown>)[part]);
      expect(ar.sort(), `${scope}.${part}`).toEqual(keys((load(scope, 'en') as Record<string, unknown>)[part]).sort());
    }
    const learning = new Set(keys(load('learning', 'ar')));
    const platform = new Set(keys(load('platform', 'ar')));
    const files = [...readdirSync(HERE).filter((f) => /^(video|security)[.-].*\.ts$/.test(f) && !f.endsWith('.spec.ts')).map((f) => join(HERE, f)),
      ...readdirSync(resolve(HERE, '../admin/learning')).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f) => resolve(HERE, '../admin/learning', f))];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/'learning\.((?:video|security)\.[a-zA-Z0-9_.]+)'/g)) if (!m[1]!.endsWith('.')) expect(learning.has(m[1]!), `${f}: ${m[1]}`).toBe(true);
      for (const m of text.matchAll(/'platform\.(learning\.[a-zA-Z0-9_.]+)'/g)) if (!m[1]!.endsWith('.')) expect(platform.has(m[1]!), `${f}: ${m[1]}`).toBe(true);
    }
  });
});
