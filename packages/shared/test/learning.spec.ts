/**
 * «التعلّم»'s shared contract (Phase 9 step 0, p9-0; docs/CONTRACTS.md «Phase 9 — step 0»): the content schema (strict,
 * limits, docText), the KaTeX options, scoring and the seeded selection, the leak walker, the limits resolver, the
 * platform setting `learning` (OFF by default), the availability helpers, the permissions and the seeded roles, the
 * error table, the site paths (in SITE_PATHS since L-X + L-S1) and the payload's forbidden keys.
 */
import { describe, expect, it } from 'vitest';
import {
  CENTER_PUBLIC_FORBIDDEN_KEYS, CENTER_SPA_ROOT_PATHS, DEFAULT_PLATFORM_SETTINGS, DEFAULT_QUIZ_SETTINGS, LEARNING_ERRORS, LEARNING_PERM_LIST,
  LEARN_SITE_PATHS, LIMIT_DEFAULTS, LIMIT_KEYS, LRN_DOC_LIMITS, LRN_MATH_MACROS, LRN_PALETTES, LRN_PALETTE_GROUP_KEYS, LearningPlatformSettingsSchema,
  LimitsWriteSchema, PORTAL_ROUTE_KEYS, QuizSettingsSchema, SEEDED_ROLES, SITE_PATHS, SPECIAL_PERMS, WORKER_UPLOAD_PATH_RE, canGradeQuiz,
  canManageLearning, canSeeLearning, canTeach, checkLrnDoc, docText, emptyLrnDoc, forbiddenLearnKeys, forbiddenPortalKeys, forbiddenPublicKeys,
  freshMacros, learningAvailableFor, learningVideoFor, lrnDocFormulas, lrnDocMediaIds, lrnKatexOptions, matchesAnyPath, mulberry32,
  parsePlatformSetting, resolveAllLimits, resolveLimitValue, scoreResponse, seededShuffle, type LrnDoc, type PermUser,
} from '../src/index.js';

const doc = (content: unknown[]): unknown => ({ type: 'doc', schemaVersion: 1, content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, marks?: unknown[]) => (marks ? { type: 'text', text, marks } : { type: 'text', text });

describe('content documents (LrnDoc)', () => {
  const rich = doc([
    { type: 'heading', attrs: { level: 2, dir: 'rtl' }, content: [t('قانون نيوتن الثاني')] },
    { type: 'paragraph', attrs: { align: 'start' }, content: [t('القوة '), { type: 'inlineMath', attrs: { latex: 'F = ma' } }, t(' حيث '), t('m', [{ type: 'italic' }])] },
    { type: 'blockMath', attrs: { latex: '\\frac{d}{dt}(mv)' } },
    { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('أولًا '), { type: 'chem', attrs: { ce: 'H2O' } })] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(t('ثالثًا'))] }] },
    { type: 'blockquote', content: [p(t('اقتباس'), { type: 'hardBreak' }, t('سطر'))] },
    { type: 'horizontalRule' },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('أ'))] }, { type: 'tableCell', content: [p(t('ب'))] }] }] },
    { type: 'image', attrs: { mediaId: 7, alt: 'رسم القوى', width: 50, caption: 'شكل 1' } },
    p(t('رابط', [{ type: 'link', attrs: { href: 'https://example.com/a?b=1' } }, { type: 'bold' }])),
  ]);

  it('accepts every P1 node, mark and attribute', () => {
    const r = checkLrnDoc(rich, 'lessonBody');
    expect(r).toMatchObject({ ok: true });
    expect(lrnDocMediaIds(rich as LrnDoc)).toEqual([7]);
    expect(lrnDocFormulas(rich as LrnDoc).map((f) => [f.path, f.kind, f.display])).toEqual([
      ['content.1.content.1.attrs.latex', 'math', false], ['content.2.attrs.latex', 'math', true], ['content.3.attrs.ce', 'chem', true],
      ['content.4.content.0.content.0.content.1.attrs.ce', 'chem', false],
    ]);
  });

  it('refuses unknown nodes, attributes and marks — never dropping them silently — and hostile values', () => {
    const bad = [
      doc([{ type: 'script', content: [] }]),
      doc([{ type: 'paragraph', attrs: { style: 'color:red' } }]),
      doc([p(t('x', [{ type: 'strike' }]))]),
      doc([p(t('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]))]),
      doc([p(t('x', [{ type: 'link', attrs: { href: 'http://example.com' } }]))]),
      doc([p(t('x', [{ type: 'link', attrs: { href: 'https://user:pw@example.com' } }]))]),
      doc([{ type: 'image', attrs: { mediaId: 1, alt: '', width: 'auto' } }]),
      doc([{ type: 'image', attrs: { mediaId: 1, alt: 'x', width: 33 } }]),
      doc([{ type: 'image', attrs: { mediaId: 1, alt: 'x', width: 'auto', src: '/x.png' } }]),
      doc([{ type: 'heading', attrs: { level: 1 }, content: [t('x')] }]),
      doc([p({ type: 'inlineMath', attrs: { latex: 'x'.repeat(LRN_DOC_LIMITS.latexMax + 1) } })]),
      doc([p({ type: 'blank', attrs: { id: 'b1' } })]),
      doc([{ type: 'callout', attrs: { tone: 'note' }, content: [p(t('x'))] }]),
      { type: 'doc', schemaVersion: 2, content: [] },
      { type: 'doc', content: [] },
      '<p>html</p>',
    ];
    for (const d of bad) expect(checkLrnDoc(d, 'lessonBody').ok, JSON.stringify(d).slice(0, 80)).toBe(false);
  });

  it('enforces the limits beyond the shape (bytes per kind, depth, nodes, text, images)', () => {
    const big = doc([p(t('س'.repeat(9000)))]);
    expect(checkLrnDoc(big, 'lessonBody').ok).toBe(true);
    expect(checkLrnDoc(big, 'choice')).toMatchObject({ ok: false, issues: [{ code: 'too_large' }] });
    let deep: unknown = p(t('x'));
    for (let i = 0; i < 9; i++) deep = { type: 'blockquote', content: [deep] };
    expect(checkLrnDoc(doc([deep]), 'lessonBody')).toMatchObject({ ok: false, issues: [{ code: 'too_deep' }] });
    const images = doc(Array.from({ length: 21 }, (_, i) => ({ type: 'image', attrs: { mediaId: i + 1, alt: 'x', width: 'auto' } })));
    expect(checkLrnDoc(images, 'lessonBody')).toMatchObject({ ok: false, issues: [{ code: 'too_many_images' }] });
    const text = doc(Array.from({ length: 3 }, () => p(t('a'.repeat(7000)))));
    expect(checkLrnDoc(text, 'lessonBody')).toMatchObject({ ok: false, issues: [{ code: 'too_much_text' }] });
  });

  it('docText: plain text, formulas as their LaTeX source, images as their alt', () => {
    expect(docText(rich as LrnDoc)).toBe([
      'قانون نيوتن الثاني', 'القوة $F = ma$ حيث m', '$$\\frac{d}{dt}(mv)$$', '\\ce{2H2 + O2 -> 2H2O}', 'أولًا \\ce{H2O}', 'ثالثًا', 'اقتباس\nسطر', 'أ | ب',
      '[رسم القوى]', 'رابط',
    ].join('\n'));
    expect(checkLrnDoc(emptyLrnDoc(), 'stem').ok).toBe(true);
  });
});

describe('KaTeX options and palettes', () => {
  it('trust off, a fresh macro object per render (a \\gdef never leaks), the fixed macro list', () => {
    const a = lrnKatexOptions();
    const b = lrnKatexOptions(true);
    expect(a).toMatchObject({ trust: false, throwOnError: false, output: 'htmlAndMathml', strict: 'ignore', maxSize: 10, maxExpand: 1000, displayMode: false });
    expect(b.displayMode).toBe(true);
    a.macros['\\gdefined'] = 'x';
    expect(freshMacros()).not.toHaveProperty('\\gdefined');
    expect(Object.keys(LRN_MATH_MACROS).sort()).toEqual(['\\C', '\\N', '\\Q', '\\R', '\\Z', '\\abs', '\\degree', '\\dv', '\\norm', '\\ohm', '\\pdv', '\\unit', '\\vb'].sort());
    expect(LRN_PALETTES.map((g) => g.key)).toEqual([...LRN_PALETTE_GROUP_KEYS]);
  });
});

describe('quizzes: settings, scoring, seeded selection', () => {
  it('the §8.3 defaults; allowBack false only with onePerPage', () => {
    expect(DEFAULT_QUIZ_SETTINGS).toMatchObject({ attempts: 1, scorePolicy: 'best', shuffleItems: true, shuffleChoices: true, onePerPage: false, allowBack: true, review: 'full_after_close', graceSec: 30 });
    expect(QuizSettingsSchema.safeParse({ allowBack: false }).success).toBe(false);
    expect(QuizSettingsSchema.safeParse({ allowBack: false, onePerPage: true }).success).toBe(true);
    expect(QuizSettingsSchema.safeParse({ unknown: 1 }).success).toBe(false);
  });

  it('scoreResponse: single, true/false, multi all-or-nothing and proportional, missing and malformed responses', () => {
    const all = { mode: 'all_or_nothing' as const };
    const prop = { mode: 'proportional' as const };
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, all, 2, { choice: 'c2' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, all, 2, { choice: 'c1' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, all, 2, null)).toEqual({ correct: null, score: 0 });
    expect(scoreResponse('true_false', { value: false }, all, 1, { value: false })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('true_false', { value: false }, all, 1, { choice: 'c1' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, all, 4, { choices: ['c1', 'c3'] })).toEqual({ correct: true, score: 4 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, all, 4, { choices: ['c1'] })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, prop, 4, { choices: ['c1'] })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, prop, 4, { choices: ['c1', 'c2'] })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c2', 'c3'] }, prop, 3, { choices: ['c1', 'c2', 'c4'] })).toEqual({ correct: false, score: 1 });
    expect(scoreResponse('mcq_multi', { correct: ['c1'] }, prop, 3, { choices: [] })).toEqual({ correct: null, score: 0 });
  });

  it('mulberry32 and seededShuffle are deterministic, keep pinned items in place, permute the rest', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 5 }, () => a());
    expect(xs).toEqual(Array.from({ length: 5 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    const items = ['c1', 'c2', 'c3', 'c4', 'c5'];
    const s1 = seededShuffle(items, mulberry32(7), (c) => c === 'c5');
    expect(s1).toEqual(seededShuffle(items, mulberry32(7), (c) => c === 'c5'));
    expect(s1[4]).toBe('c5');
    expect([...s1].sort()).toEqual(items);
    const seen = new Set(Array.from({ length: 30 }, (_, i) => seededShuffle(items, mulberry32(i)).join(',')));
    expect(seen.size).toBeGreaterThan(10);
  });
});

describe('the leak walker (forbiddenLearnKeys)', () => {
  const attempt = { attemptId: 1, items: [{ itemNo: 1, stem: {}, choices: [{ id: 'c1', doc: {} }], response: null }] };
  it('clean learner DTOs pass both walkers; a key, a score, points or the bank fail before submit', () => {
    expect(forbiddenLearnKeys(attempt)).toEqual([]);
    expect(forbiddenPortalKeys(attempt)).toEqual([]);
    expect(forbiddenLearnKeys({ items: [{ answer: { correct: ['c1'] }, points: 2 }], score: 1, bank: 3 }).sort())
      .toEqual(['bank', 'items[0].answer', 'items[0].answer.correct', 'items[0].points', 'score']);
    expect(forbiddenLearnKeys({ isCorrect: true, explanation: {} }, 'learn')).toEqual(['isCorrect', 'explanation']);
  });
  it('after submit the score and right / wrong are allowed, never the key or explanations; the full review allows them', () => {
    expect(forbiddenLearnKeys({ score: 3, maxScore: 5, items: [{ correct: true }] }, 'result')).toEqual([]);
    expect(forbiddenLearnKeys({ items: [{ answer: { value: true }, explanation: {} }] }, 'result')).toEqual(['items[0].answer', 'items[0].explanation']);
    expect(forbiddenLearnKeys({ items: [{ answer: { value: true }, explanation: {} }] }, 'review')).toEqual([]);
    for (const phase of ['learn', 'result', 'review'] as const) expect(forbiddenLearnKeys({ versions: [], srcKey: 'x', pinHash: 'y' }, phase)).toEqual(['versions', 'srcKey', 'pinHash']);
  });
});

describe('limits (§2.4)', () => {
  it('center ?? plan ?? default, for whitelisted keys and positive integers only', () => {
    expect(resolveLimitValue('learningStorageBytes', {}, {})).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' });
    expect(resolveLimitValue('learningStorageBytes', {}, { learningStorageBytes: 25e9 })).toEqual({ value: 25e9, source: 'plan' });
    expect(resolveLimitValue('learningStorageBytes', { learningStorageBytes: 1e9 }, { learningStorageBytes: 25e9 })).toEqual({ value: 1e9, source: 'center' });
    expect(resolveLimitValue('siteMediaBytes', { siteMediaBytes: -1 }, { siteMediaBytes: 'x' })).toEqual({ value: 300 * 1024 ** 2, source: 'default' });
    expect(resolveLimitValue('siteMediaCount', null, undefined)).toEqual({ value: 300, source: 'default' });
    expect(Object.keys(resolveAllLimits({}, {}))).toEqual([...LIMIT_KEYS]);
    expect(LimitsWriteSchema.safeParse({ learningStorageBytes: 5, siteMediaBytes: null }).success).toBe(true);
    expect(LimitsWriteSchema.safeParse({ studentsMax: 5 }).success).toBe(false);
    expect(LimitsWriteSchema.safeParse({ learningStorageBytes: 1.5 }).success).toBe(false);
    expect(LimitsWriteSchema.safeParse({ learningStorageBytes: 0 }).success).toBe(false);
  });
});

describe('the platform setting `learning` and availability (D25: OFF)', () => {
  it('defaults to no center, no video, the worker\'s §2.5 defaults; a minimal stored row parses with the defaults', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.learning).toEqual({
      // Phase 10 (p10-0): byPlan false = Phase 9's rule (saas-plans.spec.ts covers byPlan on)
      allCenters: false, tenantIds: [], byPlan: false, video: { allCenters: false, tenantIds: [] },
      worker: { paused: false, offPeak: { from: '23:00', to: '08:00' }, dayDuty: 0.5, maxQueuedPerCenter: 10 },
    });
    expect(LearningPlatformSettingsSchema.parse(DEFAULT_PLATFORM_SETTINGS.learning)).toEqual(DEFAULT_PLATFORM_SETTINGS.learning);
    expect(parsePlatformSetting('learning', { allCenters: false, tenantIds: [3] })).toEqual({ ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [3] });
    expect(parsePlatformSetting('learning', { allCenters: false, tenantIds: [3, 3] })).toBeNull();
    expect(parsePlatformSetting('learning', { allCenters: false, tenantIds: [], worker: { offPeak: { from: '25:00', to: '08:00' } } })).toBeNull();
  });
  it('available / video', () => {
    const s = { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [1, 2], video: { allCenters: false, tenantIds: [2, 3] } };
    expect([1, 2, 3].map((id) => learningAvailableFor(s, id))).toEqual([true, true, false]);
    expect([1, 2, 3].map((id) => learningVideoFor(s, id))).toEqual([false, true, false]);
    expect(learningAvailableFor(DEFAULT_PLATFORM_SETTINGS.learning, 1)).toBe(false);
    expect(learningVideoFor({ ...s, allCenters: true, video: { allCenters: true, tenantIds: [] } }, 9)).toBe(true);
  });
});

describe('permissions and the seeded roles', () => {
  const role = (k: string) => SEEDED_ROLES.find((r) => r.key === k)!.permissions;
  const u = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });
  it('three special permissions; admin all three, teacher teach + grade, assistant grade, nobody else', () => {
    for (const k of LEARNING_PERM_LIST) expect(SPECIAL_PERMS[k]).toEqual({ ar: expect.any(String), en: expect.any(String) });
    expect(LEARNING_PERM_LIST.filter((k) => role('admin').includes(k))).toEqual([...LEARNING_PERM_LIST]);
    expect(LEARNING_PERM_LIST.filter((k) => role('teacher').includes(k))).toEqual(['learning:teach', 'quiz:grade']);
    expect(LEARNING_PERM_LIST.filter((k) => role('assistant').includes(k))).toEqual(['quiz:grade']);
    for (const k of ['secretary', 'accountant', 'kiosk']) expect(LEARNING_PERM_LIST.filter((p) => role(k).includes(p)), k).toEqual([]);
  });
  it('manage never a teacher-limited user; teach / grade scoped; manage implies both', () => {
    expect(canManageLearning(u(['teacher'], ['*']))).toBe(false);
    expect(canTeach(u(['teacher'], role('teacher')))).toBe(true);
    expect(canGradeQuiz(u(['assistant'], role('assistant')))).toBe(true);
    expect(canTeach(u(['assistant'], role('assistant')))).toBe(false);
    expect(canSeeLearning(u(['assistant'], role('assistant')))).toBe(true);
    expect(canSeeLearning(u(['secretary'], role('secretary')))).toBe(false);
    expect(canTeach(u(['admin'], ['learning:manage']))).toBe(true);
    expect(canManageLearning(u([], [], true))).toBe(true);
  });
});

describe('errors, the site and the portal keys', () => {
  it('every LEARNING_ERRORS code has a status and both languages, no colloquial Arabic, never "Odoo"', () => {
    for (const [code, e] of Object.entries(LEARNING_ERRORS)) {
      expect(e.status, code).toBeGreaterThanOrEqual(400);
      expect(e.message.ar.length, code).toBeGreaterThan(5);
      expect(e.message.en.length, code).toBeGreaterThan(5);
      expect(`${e.message.ar} ${e.message.en}`, code).not.toMatch(/odoo/i);
      expect(e.message.ar, code).not.toMatch(/(?:^|\s)(?:مش|عايز|دلوقتي|عشان|ازاي|إزاي)(?:\s|$)/);
    }
  });
  it('/learn and /learn/* are SITE_PATHS (L-X + L-S1 added them together) and never shadow an SPA root', () => {
    for (const path of ['/learn', '/learn/math-sec3']) {
      expect(matchesAnyPath(SITE_PATHS, path), path).toBe(true);
      expect(matchesAnyPath(LEARN_SITE_PATHS, path), path).toBe(true);
    }
    expect(matchesAnyPath(LEARN_SITE_PATHS, '/learning')).toBe(false);
    for (const p of CENTER_SPA_ROOT_PATHS) expect(matchesAnyPath(LEARN_SITE_PATHS, p.replace(/\/\*$/, '/x')), p).toBe(false);
  });
  it('the public payload never holds questions, answers, attempts or learners; FAQ items (q / a) stay allowed', () => {
    for (const k of ['questions', 'answer', 'attempts', 'learners']) expect(CENTER_PUBLIC_FORBIDDEN_KEYS as readonly string[]).toContain(k);
    expect(forbiddenPublicKeys({ pages: [{ doc: { sections: [{ type: 'faq', data: { items: [{ q: { ar: 'س' }, a: { ar: 'ج' } }] } }] } }] })).toEqual([]);
    expect(forbiddenPublicKeys({ learn: { courses: [{ learners: 3 }] } })).toEqual(['learn.courses.0.learners']);
  });
  it('the access log has a `learn` key; the worker may upload only its own rendition paths', () => {
    expect(PORTAL_ROUTE_KEYS).toContain('learn');
    for (const ok of ['720p/init.mp4', '360p/00001.m4s', 'poster.jpg']) expect(WORKER_UPLOAD_PATH_RE.test(ok), ok).toBe(true);
    for (const bad of ['../x', '720p/../../k', '240p/00001.m4s', '720p/1.m4s', 'poster.png', '/poster.jpg']) expect(WORKER_UPLOAD_PATH_RE.test(bad), bad).toBe(false);
  });
});
