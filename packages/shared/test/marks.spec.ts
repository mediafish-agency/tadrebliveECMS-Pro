import { describe, expect, it } from 'vitest';
import {
  EXAM_ERRORS, MARK_RATINGS, MARKS_LIMITS, RESULTS_ERRORS, RESULTS_TOKEN_RE, formatScore, markPercent, markPercentSql, markRating, markRatingDef,
  markRatingSql, percentRating, percentText, scoreText, toHundredths,
} from '../src/marks.js';
import { MARK_RATING_OPTIONS } from '../src/registry/marks.js';

describe('markRating: the Egyptian scale with exact integer comparisons', () => {
  it('maps the boundaries: 85 ممتاز, 75 جيد جدًا, 65 جيد, 50 مقبول, below ضعيف', () => {
    expect(markRating(85, 100)).toBe('excellent');
    expect(markRating(84.99, 100)).toBe('very_good');
    expect(markRating(75, 100)).toBe('very_good');
    expect(markRating(74.99, 100)).toBe('good');
    expect(markRating(65, 100)).toBe('good');
    expect(markRating(64.99, 100)).toBe('pass');
    expect(markRating(50, 100)).toBe('pass');
    expect(markRating(49.99, 100)).toBe('weak');
    expect(markRating(0, 10)).toBe('weak');
    expect(markRating(10, 10)).toBe('excellent');
  });

  it('never trips on binary fractions (17/20, 8.5/10, 0.85/1, 0.1 + 0.2 style values)', () => {
    expect(markRating(17, 20)).toBe('excellent');
    expect(markRating(8.5, 10)).toBe('excellent');
    expect(markRating(0.85, 1)).toBe('excellent');
    expect(markRating(5.1, 6)).toBe('excellent'); // 85 % exactly
    expect(markRating(5.09, 6)).toBe('very_good');
    expect(markRating(0.3, 0.6)).toBe('pass');
  });

  it('is null without a score or with a maximum ≤ 0', () => {
    expect(markRating(null, 10)).toBeNull();
    expect(markRating(5, 0)).toBeNull();
    expect(markRating(5, null)).toBeNull();
  });

  it('has a bilingual label and a colour per rating; the registry options follow it', () => {
    expect(MARK_RATINGS.map((r) => r.label.ar)).toEqual(['ممتاز', 'جيد جدًا', 'جيد', 'مقبول', 'ضعيف']);
    expect(markRatingDef('weak').color).toBe('bad');
    expect(MARK_RATING_OPTIONS.map((o) => o.value)).toEqual(MARK_RATINGS.map((r) => r.key));
  });
});

describe('markPercent: truncated to one decimal, never rounded up past a boundary', () => {
  it('truncates', () => {
    expect(markPercent(17, 20)).toBe(85);
    expect(markPercent(8.49, 10)).toBe(84.9);
    expect(markPercent(84.99, 100)).toBe(84.9);
    expect(markPercent(1, 3)).toBe(33.3);
    expect(markPercent(2, 3)).toBe(66.6);
    expect(markPercent(0, 7)).toBe(0);
    expect(markPercent(null, 7)).toBeNull();
  });

  it('agrees with the rating at every boundary', () => {
    for (let h = 0; h <= 10000; h += 1) {
      const score = h / 100;
      expect(percentRating(markPercent(score, 100)), String(score)).toBe(markRating(score, 100));
    }
  });
});

describe('text', () => {
  it('formatScore drops trailing zeros and keeps two decimals at most', () => {
    expect(formatScore(18)).toBe('18');
    expect(formatScore(8.5)).toBe('8.5');
    expect(formatScore(7.25)).toBe('7.25');
    expect(formatScore(0.1 + 0.2)).toBe('0.3');
    expect(formatScore(10.0)).toBe('10');
    expect(formatScore(null)).toBe('');
  });

  it('scoreText: «18 من 20» in Arabic, 18 / 20 in English; percentText', () => {
    expect(scoreText(18, 20)).toBe('18 من 20');
    expect(scoreText(8.5, 10, 'en')).toBe('8.5 / 10');
    expect(scoreText(null, 10)).toBe('');
    expect(percentText(90)).toBe('90%');
    expect(percentText(84.9)).toBe('84.9%');
    expect(toHundredths(0.29)).toBe(29);
  });
});

describe('SQL twins', () => {
  it('compare exactly and guard nulls / a zero maximum', () => {
    expect(markRatingSql('t.score', 'x.max')).toContain("when (t.score) * 100 >= 85 * (x.max) then 'excellent'");
    expect(markRatingSql('t.score', 'x.max')).toContain("(x.max) <= 0 then null");
    expect(markPercentSql('a', 'b')).toBe('(case when (a) is null or (b) is null or (b) <= 0 then null else floor((a) * 1000 / (b)) / 10 end)');
  });
});

describe('limits, token and errors', () => {
  it('RESULTS_TOKEN_RE is 22 base64url characters exactly', () => {
    expect(RESULTS_TOKEN_RE.test('AbCdEfGhIjKlMnOpQrSt_-')).toBe(true);
    for (const v of ['AbCdEfGhIjKlMnOpQrSt_', 'AbCdEfGhIjKlMnOpQrSt_-x', 'AbCdEfGhIjKlMnOpQrSt+/']) expect(RESULTS_TOKEN_RE.test(v), v).toBe(false);
  });

  it('limits and error tables', () => {
    expect(MARKS_LIMITS).toMatchObject({ maxScoreMax: 1000, defaultMax: 10, latestSessions: 40, recentDays: 120 });
    expect(RESULTS_ERRORS.results_link_invalid.status).toBe(404);
    for (const e of Object.values(EXAM_ERRORS)) expect(e.message.ar && e.message.en).toBeTruthy();
    expect(EXAM_ERRORS.exam_published_delete.status).toBe(409);
  });
});
