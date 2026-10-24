import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, LearningPlatformSettingsSchema, type LearningPlatformSetting } from '@ecms/shared';
import {
  VIDEO_MODES, sameVideo, sameWorkerForm, videoListing, videoLosses, videoModeOf, videoWithoutLearning, workerFromForm, workerToForm, type WorkerForm,
} from './learning-video';
import { learningLosses, lossDomain } from './learning-availability';

const setting = (p: Partial<LearningPlatformSetting>): LearningPlatformSetting => ({ ...structuredClone(DEFAULT_PLATFORM_SETTINGS.learning), ...p });
const v = (allCenters: boolean, tenantIds: number[]) => ({ allCenters, tenantIds });

describe('«الفيديو المحمي» (p9c, platform setting learning.video)', () => {
  it('the mode of a stored listing, and the listing each mode saves (off clears the list; «جميع مراكز التعلّم» keeps it)', () => {
    expect(videoModeOf(v(false, []))).toBe('off');
    expect(videoModeOf(v(true, []))).toBe('all');
    expect(videoModeOf(v(true, [3]))).toBe('all');
    expect(videoModeOf(v(false, [3]))).toBe('some');
    expect(videoListing('off', [1, 2])).toEqual(v(false, []));
    expect(videoListing('all', [1, 2])).toEqual(v(true, [1, 2]));
    expect(videoListing('some', [1, 2])).toEqual(v(false, [1, 2]));
    // every stored listing round-trips through the form exactly (no false «unsaved»)
    for (const s of [v(false, []), v(true, []), v(true, [4, 2]), v(false, [7])]) expect(sameVideo(videoListing(videoModeOf(s), s.tenantIds), s)).toBe(true);
    expect(sameVideo(v(false, [1, 2]), v(false, [2, 1]))).toBe(true);
    expect(sameVideo(v(false, [1]), v(true, [1]))).toBe(false);
    expect(VIDEO_MODES).toEqual(['off', 'all', 'some']);
  });

  it('marks the chosen centers that have no «التعلّم» (they get no video)', () => {
    expect(videoWithoutLearning(v(false, [1, 2]), [1, 3, 2, 4])).toEqual([3, 4]);
    expect(videoWithoutLearning(v(true, []), [1, 3])).toEqual([]);
    expect(videoWithoutLearning(v(false, []), [])).toEqual([]);
  });

  it('asks first only when a center that keeps «التعلّم» loses protected video', () => {
    const s = (learning: [boolean, number[]], video: [boolean, number[]]) => setting({ allCenters: learning[0], tenantIds: learning[1], video: v(...video) });
    // additions, or «جميع مراكز التعلّم» chosen: nobody loses it
    expect(videoLosses(s([false, [1, 2]], [false, [1]]), s([false, [1, 2]], [false, [1, 2]]))).toBe('none');
    expect(videoLosses(s([false, [1, 2]], [false, [1]]), s([false, [1, 2]], [true, []]))).toBe('none');
    // a listed center taken off; the list emptied («إيقاف»)
    expect(videoLosses(s([false, [1, 2]], [false, [1, 2]]), s([false, [1, 2]], [false, [2]]))).toBe('some');
    expect(videoLosses(s([false, [1, 2]], [false, [1, 2]]), s([false, [1, 2]], [false, []]))).toBe('off');
    // a center without «التعلّم» never had video: taking it off loses nothing
    expect(videoLosses(s([false, [1]], [false, [1, 9]]), s([false, [1]], [false, [1]]))).toBe('none');
    // a center that loses «التعلّم» too is asked about by learningLosses, not here
    expect(videoLosses(s([false, [1, 2]], [false, [1, 2]]), s([false, [1]], [false, [1]]))).toBe('none');
    // «جميع مراكز التعلّم» → a list: the learning centers left out lose it
    expect(videoLosses(s([false, [1, 2]], [true, []]), s([false, [1, 2]], [false, [1]]))).toBe('all');
    expect(videoLosses(s([false, [1, 2]], [true, []]), s([false, [1, 2]], [false, [1, 2]]))).toBe('none');
    expect(videoLosses(s([true, []], [true, []]), s([true, []], [false, [1, 2]]))).toBe('all');
    expect(videoLosses(s([true, []], [true, []]), s([true, []], [false, []]))).toBe('off');
    // nobody had it (no «التعلّم» anywhere)
    expect(videoLosses(s([false, []], [true, []]), s([false, []], [false, []]))).toBe('none');
  });
});

describe('«معالجة الفيديو» (p9c, platform setting learning.worker)', () => {
  const stored = DEFAULT_PLATFORM_SETTINGS.learning.worker;
  const form = (p: Partial<WorkerForm> = {}): WorkerForm => ({ ...workerToForm(stored), ...p });

  it('the default reads as 23:00–08:00, 50 %, 10 a center, not paused; unchanged it saves the same value', () => {
    expect(form()).toEqual({ paused: false, from: '23:00', to: '08:00', dutyPct: 50, maxQueued: 10 });
    expect(workerFromForm(form(), stored)).toEqual(stored);
    expect(sameWorkerForm(form(), workerToForm(stored))).toBe(true);
  });

  it('a changed form saves what the shared schema accepts (the day duty as a share of 1)', () => {
    const w = workerFromForm(form({ paused: true, from: '22:30', to: '07:15', dutyPct: 35, maxQueued: 12 }), stored);
    expect(w).toEqual({ paused: true, offPeak: { from: '22:30', to: '07:15' }, dayDuty: 0.35, maxQueuedPerCenter: 12 });
    expect(LearningPlatformSettingsSchema.safeParse({ ...DEFAULT_PLATFORM_SETTINGS.learning, worker: w }).success).toBe(true);
    expect(workerFromForm(form({ dutyPct: 0 }), stored)?.dayDuty).toBe(0);
    expect(workerFromForm(form({ dutyPct: 100 }), stored)?.dayDuty).toBe(1);
    expect(sameWorkerForm(form({ maxQueued: 11 }), form())).toBe(false);
  });

  it('a stored day duty whose percentage did not change is kept as stored; fields this form does not know stay', () => {
    const odd = { ...stored, dayDuty: 0.333, extra: 'kept' } as typeof stored;
    expect(workerToForm(odd).dutyPct).toBe(33);
    expect(workerFromForm(workerToForm(odd), odd)).toEqual(odd);
    expect(workerFromForm({ ...workerToForm(odd), dutyPct: 34 }, odd)?.dayDuty).toBe(0.34);
  });

  it('nothing is saved while a field is empty or out of range', () => {
    for (const bad of [{ from: null }, { to: '' }, { from: '24:00' }, { to: '7:15' }, { dutyPct: null }, { dutyPct: -1 }, { dutyPct: 101 }, { dutyPct: 12.5 },
      { maxQueued: 0 }, { maxQueued: 101 }, { maxQueued: null }] as Partial<WorkerForm>[]) {
      expect(workerFromForm(form(bad), stored), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the section\'s texts (platform scope)', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const I18N = resolve(HERE, '../../../../../public/i18n/platform');
  const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;
  const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
  const src = readFileSync(join(HERE, 'learning.section.ts'), 'utf8');

  it('every key the section names exists in Arabic and English (the dynamic ones too); the «later» line is gone', () => {
    const used = new Set([...src.matchAll(/'(platform\.settings\.[a-zA-Z0-9_.]+)'/g)].map((m) => m[1]!).filter((k) => !k.endsWith('.')));
    const keys = [...used].map((k) => k.replace(/^platform\./, ''));
    // the section's own `t()` keys
    for (const m of src.matchAll(/t\('([a-zA-Z]+)'\)/g)) keys.push(`settings.learning.${m[1]}`);
    for (const m of VIDEO_MODES) keys.push(`settings.learning.videoModes.${m}`, `settings.learning.videoModeHints.${m}`);
    for (const k of ['confirmVideoOff', 'confirmVideoAll', 'confirmVideoSome', 'confirmCloseAll', 'confirmCloseSome']) keys.push(`settings.learning.${k}`);
    // Phase 10: the texts named with a count (tn) and the byPlan variants
    for (const m of src.matchAll(/tn\('([a-zA-Z]+)'/g)) keys.push(`settings.learning.${m[1]}`);
    for (const k of ['confirmByPlanCount', 'confirmVideoByPlanCount', 'confirmByPlanUnknown', 'confirmVideoByPlanUnknown', 'confirmByPlanNone']) keys.push(`settings.learning.${k}`);
    expect(keys.length).toBeGreaterThan(40);
    for (const lang of ['ar', 'en']) {
      const copy = load(lang);
      for (const k of keys) expect(typeof get(copy, k) === 'string' && (get(copy, k) as string).length > 0, `${lang}: ${k}`).toBe(true);
      expect(get(copy, 'settings.learning.videoLater'), lang).toBeUndefined();
    }
  });
});

describe('Phase 10 «حسب الباقة» (learning.byPlan)', () => {
  const s = (all: boolean, ids: number[], video: [boolean, number[]], byPlan?: boolean) =>
    setting({ allCenters: all, tenantIds: ids, video: v(...video), ...(byPlan === undefined ? {} : { byPlan }) });
  const none = { learning: false, video: false };
  const learningOnly = { learning: true, video: false };
  const both = { learning: true, video: true };

  it('without byPlan on either side every answer is Phase 9\'s (byPlan false or absent)', () => {
    for (const bp of [undefined, false]) {
      expect(learningLosses(s(true, [], [false, []], bp), s(false, [2], [false, []], bp))).toBe('all');
      expect(learningLosses(s(false, [1, 2], [false, []], bp), s(false, [2], [false, []], bp))).toBe('some');
      expect(learningLosses(s(false, [1], [false, []], bp), s(true, [], [false, []], bp))).toBe('none');
      expect(videoLosses(s(true, [], [true, []], bp), s(true, [], [false, [1, 2]], bp))).toBe('all');
      expect(videoLosses(s(true, [], [true, []], bp), s(true, [], [false, []], bp))).toBe('off');
      expect(videoWithoutLearning({ allCenters: false, tenantIds: [1], byPlan: bp }, [1, 3])).toEqual([3]);
    }
  });

  it('turning it on (with «جميع المراكز») takes «التعلّم» from the centers whose plan lacks it: asked as «byPlan»', () => {
    expect(learningLosses(s(true, [], [false, []]), s(true, [], [false, []], true))).toBe('byPlan');
    // turning it off, or on without «جميع المراكز», takes nothing
    expect(learningLosses(s(true, [], [false, []], true), s(true, [], [false, []], false))).toBe('none');
    expect(learningLosses(s(false, [1], [false, []]), s(false, [1], [false, []], true))).toBe('none');
    // «جميع المراكز» off while by plan: every unlisted center loses it
    expect(learningLosses(s(true, [], [false, []], true), s(false, [2], [false, []], true))).toBe('all');
  });

  it('a listed center taken off keeps «التعلّم» when its plan includes it; unknown plans are asked about', () => {
    const prev = s(true, [1, 2], [false, []], true);
    const next = s(true, [2], [false, []], true);
    expect(learningLosses(prev, next, (id) => (id === 1 ? both : null))).toBe('none');
    expect(learningLosses(prev, next, (id) => (id === 1 ? none : null))).toBe('some');
    expect(learningLosses(prev, next)).toBe('some');
  });

  it('protected video: «جميع مراكز التعلّم» by plan stops it only where the plan lacks it («byPlan»); the list stays the exceptions', () => {
    expect(videoLosses(s(true, [], [true, []]), s(true, [], [true, []], true))).toBe('byPlan');
    expect(videoLosses(s(true, [], [true, []], true), s(true, [], [true, []], false))).toBe('none');
    // a video exception whose plan lacks video, taken off the list
    expect(videoLosses(s(true, [], [true, [5]], true), s(true, [], [true, []], true), (id) => (id === 5 ? learningOnly : null))).toBe('some');
    expect(videoLosses(s(true, [], [true, [5]], true), s(true, [], [true, []], true), (id) => (id === 5 ? both : null))).toBe('none');
    // «جميع مراكز التعلّم» left for a list, by plan: the plan-covered centers left out lose it
    expect(videoLosses(s(true, [], [true, []], true), s(true, [], [false, [1]], true))).toBe('all');
  });

  it('a chosen video center is marked «no «التعلّم»» only when its plan is known to lack it (by plan); a listed one never', () => {
    const learning = { allCenters: true, tenantIds: [1], byPlan: true };
    expect(videoWithoutLearning(learning, [1, 2, 3], (id) => (id === 2 ? none : id === 3 ? null : both))).toEqual([2]);
    expect(videoWithoutLearning(learning, [4])).toEqual([]);
    expect(videoWithoutLearning({ allCenters: false, tenantIds: [1], byPlan: true }, [1, 4])).toEqual([4]);
  });
});

describe('the second review (F2): the «حسب الباقة» switch gives a notice period — the count and the words', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const I18N = resolve(HERE, '../../../../../public/i18n/platform');
  const plans = new Map([[1, { learning: false, video: false }], [2, { learning: true, video: true }], [3, { learning: true, video: false }]]);

  it('counts a plan without «التعلّم» and, for «التعلّم», a plan out of standing (a lapsed never-paid trial, locked, cancelled); never ended, a running grace, a listed center', () => {
    expect(lossDomain('learning', plans, [9])).toEqual({
      and: [
        { or: [['planId', 'in', [1]], ['state', '=', 'locked'], { and: [['state', 'in', ['past_due', 'read_only', 'cancelled']], ['currentPeriodEnd', 'not set'], ['billingMode', '!=', 'free']] }] },
        ['state', '!=', 'ended'],
        { or: [['learningGraceUntil', 'not set'], ['learningGraceUntil', '<', '$today']] },
        ['tenantId', 'not in', [9]],
      ],
    });
    // protected video: the plans with «التعلّم» but not video (the out-of-standing ones are counted by «التعلّم»)
    expect(lossDomain('video', plans, [])).toEqual({
      and: [{ or: [['planId', 'in', [3]]] }, ['state', '!=', 'ended'], { or: [['learningGraceUntil', 'not set'], ['learningGraceUntil', '<', '$today']] }],
    });
    expect(lossDomain('video', new Map([[2, { learning: true, video: true }]]), [])).toBeNull();
  });

  it('the confirmation names the count and the first day it may stop, in both languages', () => {
    for (const lang of ['ar', 'en']) {
      const copy = JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as { settings: { learning: Record<string, string> }; subscription: { reasons: Record<string, string> } };
      expect(copy.settings.learning['confirmByPlanCount']).toMatch(/\{\{n\}\}[\s\S]*\{\{date\}\}/);
      expect(copy.settings.learning['confirmByPlanUnknown']).toContain('{{date}}');
      expect(copy.settings.learning['confirmByPlanCount']).toContain('14');
      expect(copy.subscription.reasons['learning_grace_by_plan']).toContain('{{date}}');
      // re-review #3: a center taken off the list while «حسب الباقة» is on gets the notice too — the dialog says so
      expect(copy.settings.learning['confirmCloseSomeByPlan']).toContain('{{date}}');
    }
    const src = readFileSync(join(HERE, 'learning.section.ts'), 'utf8');
    expect(src).toContain('SAAS_LEARNING_FLIP_NOTICE_DAYS');
    expect(src).toContain('confirmCloseSomeByPlan');
  });
});
