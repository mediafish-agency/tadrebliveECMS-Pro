/**
 * Phase 10's site copy for «التعلّم» (the built-in learning «باقة التعلّم» sells): /features/learning. Its numbers come
 * from the shared data, never typed (plans.ts LEARNING_COPY_FACTS); the page is reachable from the nav, the overview and
 * the home page; it says «باقة التعلّم» and links /pricing; protection is said only in the approved P2 words
 * (docs/design/copy/learning/claims.md, docs/LEARNING.md §3, §6), never a forbidden claim (pricing-plans.spec checks
 * every page too).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIFECYCLE, DEFAULT_LRN_SETTINGS, SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_STORAGE_PACK_BYTES, saasStoragePackName, type SiteSection,
} from '@ecms/shared';
import { SEED_PAGES, seedGlobals } from '../../src/cms/seed/index.js';
import { LEARNING_COPY_FACTS, STORAGE_PACK_NAME } from '../../src/cms/seed/plans.js';

const SQL_0018 = readFileSync(resolve(__dirname, '../../drizzle/platform/0018_plans_addons.sql'), 'utf8');
const page = (slug: string) => SEED_PAGES.find((p) => p.slug === slug)!;
const json = (v: unknown) => JSON.stringify(v);
const LEARNING = page('features/learning');

describe('the numbers come from the shared data', () => {
  it('LEARNING_COPY_FACTS: the Learning plan’s storage, the pack, the originals kept, the trial', () => {
    const gib = 1024 ** 3;
    expect(LEARNING_COPY_FACTS.storage).toEqual({ ar: `${SAAS_LEARNING_PLAN_STORAGE_BYTES / gib} جيجابايت`, en: `${SAAS_LEARNING_PLAN_STORAGE_BYTES / gib} GB` });
    expect(LEARNING_COPY_FACTS.packSize.en).toBe(`${SAAS_STORAGE_PACK_BYTES / gib} GB`);
    // the pack's name from its size is the seeded (= 0018's) name
    expect(LEARNING_COPY_FACTS.packName).toEqual(saasStoragePackName(SAAS_STORAGE_PACK_BYTES));
    expect(LEARNING_COPY_FACTS.packName).toEqual(STORAGE_PACK_NAME);
    expect(LEARNING_COPY_FACTS.sourceKeptDays).toBe(DEFAULT_LRN_SETTINGS.keepSourceDays);
    expect(LEARNING_COPY_FACTS.trialDays).toBe(DEFAULT_LIFECYCLE.trialDays);
    // 0018's limits are the same bytes
    expect(SQL_0018).toContain(`'{"learningStorageBytes": ${SAAS_LEARNING_PLAN_STORAGE_BYTES}}'::jsonb`);
    expect(SQL_0018).toContain(`'learningStorageBytes', ${SAAS_STORAGE_PACK_BYTES}, 'learning'`);
  });

  it('the page states those numbers', () => {
    const f = LEARNING_COPY_FACTS;
    const t = json(LEARNING.doc);
    expect(t).toContain(`${f.storage.ar} لملفات التعلّم`);
    expect(t).toContain(`${f.storage.en} for learning files`);
    expect(t).toContain(`يُحفظ ${f.sourceKeptDays} يومًا لإعادة المعالجة`);
    expect(t).toContain(`kept for ${f.sourceKeptDays} days for reprocessing`);
  });
});

describe('/features/learning is part of «باقة التعلّم» and reachable', () => {
  it('names the Learning plan and links /pricing (a row and the FAQ)', () => {
    const rows = LEARNING.doc.sections.find((s) => s.type === 'feature-rows') as SiteSection<'feature-rows'>;
    expect(rows.data.items.map((r) => r.link?.href ?? null)).toEqual([null, null, null, null, null, '/pricing']);
    const faq = json(LEARNING.doc.sections.find((s) => s.type === 'faq'));
    expect(faq).toContain('(/pricing)');
    expect(json(LEARNING.doc)).toContain('«التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية');
    expect(json(LEARNING.doc)).toContain('“Learning” is included in the Learning plan and in the free trial');
    expect(LEARNING.nav).toEqual({ header: false, footer: false, order: 15 });
  });

  it('the footer, the /features overview and the home bento link it; /features/lms stays', () => {
    const footer = seedGlobals().footer.columns[0]!.links.map((x) => x.href);
    expect(footer.slice(0, 3)).toEqual(['/features', '/pricing', '/features/learning']);
    expect(footer).toContain('/features/lms');
    expect(json(page('features').doc)).toContain('"href":"/features/learning"');
    expect(json(page('features').doc)).toContain('"href":"/features/lms"');
    expect(json(page('home').doc)).toContain('"href":"/features/learning"');
  });
});

describe('protection: the approved words only', () => {
  const FORBIDDEN = /لا يمكن تسجيل|حماية كاملة|DRM|يمنع التصوير|منع تسجيل الشاشة|cannot be recorded|full protection|prevents filming|blocks? screen recording|iPhone|Android/i;
  const APPROVED = [/فيديوهات مشفّرة لا تعمل خارج حساب الطالب/g, /علامة مائية متحركة تكشف من سرّب الفيديو/g, /encrypted videos that do not play outside the student’s account/gi,
    /a moving watermark that reveals who leaked the video/gi,
    /لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب\./g,
    /Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder\./g];

  it('no forbidden claim, and every encrypted-video or watermark mention is an approved line', () => {
    // the approved limit says what nothing can stop («تمنع تسجيل الشاشة»): checked once the approved lines are out
    const rest = APPROVED.reduce((x, re) => x.replace(re, ''), json(LEARNING.doc));
    expect(rest).not.toMatch(FORBIDDEN);
    expect(rest).not.toMatch(/(?:فيديو|فيديوهات|دروس)[^.،"]{0,20}مشفّر|علامة مائية|encrypted (?:video|lesson)|watermark/i);
  });

  it('the approved one-device line is verbatim', () => {
    expect(json(LEARNING.doc)).toContain('مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة');
  });
});
