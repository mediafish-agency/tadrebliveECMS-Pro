import { describe, expect, it } from 'vitest';
import { DEFAULT_QUIZ_SETTINGS, type LrnQuizItemDto } from '@ecms/shared';
import { cairoIso, cairoParts, itemCount, itemsInput, poolShort, settingsForm, settingsProblem, settingsWrite } from './quiz-model';

describe('the quiz builder\'s rules', () => {
  it('Cairo wall time ⇄ instants, across summer time', () => {
    // winter (+02:00) and summer (+03:00) in Egypt
    expect(cairoIso('2026-01-15', '09:30')).toBe('2026-01-15T09:30:00+02:00');
    expect(cairoIso('2026-07-15', '09:30')).toBe('2026-07-15T09:30:00+03:00');
    expect(cairoParts('2026-07-15T06:30:00Z')).toEqual({ date: '2026-07-15', time: '09:30' });
    expect(cairoParts('2026-01-15T07:30:00.000Z')).toEqual({ date: '2026-01-15', time: '09:30' });
    for (const iso of [cairoIso('2026-10-29', '23:00'), cairoIso('2026-04-30', '12:00')]) {
      const p = cairoParts(iso);
      expect(cairoIso(p.date, p.time)).toBe(iso);
    }
  });

  it('defaults round-trip; minutes ⇄ seconds; one-per-page rules; explanations only with the full review', () => {
    const f = settingsForm(DEFAULT_QUIZ_SETTINGS);
    expect(f).toMatchObject({ timeMin: null, attempts: 1, review: 'full_after_close', onePerPage: false, allowBack: true });
    expect(settingsWrite({ ...f, timeMin: 30 }).timeLimitSec).toBe(1800);
    expect(settingsWrite({ ...f, allowBack: false }).allowBack).toBe(true);
    expect(settingsWrite({ ...f, onePerPage: true, allowBack: false }).allowBack).toBe(false);
    expect(settingsWrite({ ...f, review: 'score', showExplanations: true }).showExplanations).toBe(false);
    expect(settingsWrite({ ...f, attempts: 40, passPct: 0, graceSec: 900 })).toMatchObject({ attempts: 10, passPct: null, graceSec: 300 });
  });

  it('the window must be in order', () => {
    const f = settingsForm(DEFAULT_QUIZ_SETTINGS);
    expect(settingsProblem({ ...f, fromDate: '2026-11-02', fromTime: '10:00', untilDate: '2026-11-01', untilTime: '10:00' })).toBe('window_order');
    expect(settingsProblem({ ...f, fromDate: '2026-11-01', fromTime: '10:00', untilDate: '2026-11-01', untilTime: '12:00' })).toBeNull();
  });

  it('items back to the API; pools count their draw; a short pool is flagged', () => {
    const items: LrnQuizItemDto[] = [
      { kind: 'question', questionId: 3, points: null, type: 'mcq_single', stemPreview: 'س', status: 'active' },
      { kind: 'pool', pool: { bankIds: [1], count: 5 }, points: 2, candidates: 3 },
    ];
    expect(itemsInput(items)).toEqual([{ kind: 'question', questionId: 3, points: null }, { kind: 'pool', pool: { bankIds: [1], count: 5 }, points: 2 }]);
    expect(itemCount(items)).toBe(6);
    expect(poolShort(items[1]!)).toBe(true);
    expect(poolShort(items[0]!)).toBe(false);
  });
});
