/**
 * Tenant migration 0003_formal_arabic_defaults: the defaults the provisioning seed used to write in colloquial Arabic
 * (grade names, the full-course plan name, the system roles' names, a WhatsApp template saved equal to the old
 * default) become the formal text the seed writes now — only where a row still holds the old seeded text. What a
 * center edited or created stays, no rename creates a duplicate name, nothing else changes, and a second run is a no-op.
 * Each case runs in a scratch schema (empty copies of the four tables) inside a transaction that is rolled back, so it
 * starts from exactly the old seed whatever the test database holds (local DB `scripts/dev-tenant-db.sh a4`, override
 * with ECMS_DOMAIN_TEST_DB=<name>).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { LEGACY_GRADE_NAMES, LEGACY_PLAN_NAMES, SEEDED_ROLES } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import { SEED_GRADES, SEED_PLANS } from '../../src/db/seed-data.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from grades limit 1').then(() => true, () => false);
afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0003_formal_arabic_defaults.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

const invert = (m: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a]));
const OLD_GRADE = invert(LEGACY_GRADE_NAMES);
const OLD_PLAN = invert(LEGACY_PLAN_NAMES);
/** SEEDED_ROLES' Arabic names before 0003 */
const OLD_ROLE: Record<string, string> = { owner: 'مدير السنتر', admin: 'مدير', secretary: 'سكرتارية', accountant: 'محاسب', teacher: 'مدرس', assistant: 'مساعد' };
/** the system roles that existed when 0003 ran (later ones, e.g. 0011's kiosk, came with their formal names) */
const ROLES_THEN = SEEDED_ROLES.filter((r) => r.key in OLD_ROLE);
/** DEFAULT_REMINDER_TEMPLATES before 0003 */
const OLD_TEMPLATE = {
  absence: [
    'السلام عليكم يا فندم،',
    'بنبلغ حضرتك بغياب {student} عن حصة {group} يوم {day} {date} الساعة {time}.',
    'ياريت تطمنونا، ولو في أي ظرف بلغونا.',
    '{center}',
  ].join('\n'),
  due: [
    'السلام عليكم يا فندم،',
    'بنفكّر حضرتك إن على {student} مصاريف مستحقة بقيمة {amount} من يوم {due_date}.',
    'ياريت تتفضلوا بالدفع في أقرب وقت، ولو دفعتوا خلاص فمتشكرين جدًا ومعلش على الإزعاج.',
    '{center}',
  ].join('\n'),
};

type Client = pg.PoolClient;
const TABLES = ['grades', 'payment_plans', 'roles', 'center_settings'] as const;

/** Run `fn` against empty copies of the tables 0003 touches, then roll everything back. */
async function scratch(fn: (c: Client) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('create schema m0003_test');
    for (const t of TABLES) await c.query(`create table m0003_test.${t} (like public.${t} including all)`);
    await c.query('set local search_path to m0003_test, public');
    await fn(c);
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

const migrate = async (c: Client): Promise<void> => {
  for (const s of MIGRATION) await c.query(s);
};

/** The four tables, every column, in a stable order. */
async function snapshot(c: Client): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t] = (await c.query(`select * from ${t} order by id`)).rows;
  return out;
}

/** The seed as it was before 0003 (grades, plans, system roles) and a center_settings row. */
async function seedOld(c: Client, settings: { absence?: string | null; due?: string | null } = {}): Promise<void> {
  for (const g of SEED_GRADES) {
    await c.query('insert into grades (stage, level, name_ar, short_ar, name_en, sequence) values ($1, $2, $3, $4, $5, $6)',
      [g.stage, g.level, OLD_GRADE[g.nameAr] ?? g.nameAr, OLD_GRADE[g.shortAr] ?? g.shortAr, g.nameEn, g.sequence]);
  }
  for (const p of SEED_PLANS) {
    await c.query('insert into payment_plans (name_ar, name_en, type, amount, installments_count) values ($1, $2, $3, $4, $5)',
      [OLD_PLAN[p.nameAr] ?? p.nameAr, p.nameEn, p.type, p.amount, p.installmentsCount]);
  }
  for (const r of ROLES_THEN) {
    await c.query('insert into roles (key, name_ar, name_en, permissions, is_system) values ($1, $2, $3, $4, true)', [r.key, OLD_ROLE[r.key], r.nameEn, r.permissions]);
  }
  await c.query('insert into center_settings (id, name_ar, wa_absence_template, wa_due_template) values (1, $1, $2, $3)',
    ['مركز النور', settings.absence ?? null, settings.due ?? null]);
}

describe.skipIf(!dbUp)('tenant migration 0003: formal Arabic for the seeded defaults', () => {
  it('turns the old seed into exactly what the seed writes now, touching nothing else', async () => {
    await scratch(async (c) => {
      await seedOld(c, { absence: OLD_TEMPLATE.absence, due: OLD_TEMPLATE.due });
      const before = await snapshot(c);
      await migrate(c);
      const after = await snapshot(c);

      const grades = (await c.query('select stage, level, name_ar, short_ar, name_en, sequence from grades order by sequence')).rows;
      expect(grades).toEqual(SEED_GRADES.map((g) => ({ stage: g.stage, level: g.level, name_ar: g.nameAr, short_ar: g.shortAr, name_en: g.nameEn, sequence: g.sequence })));
      expect((await c.query('select name_ar from payment_plans order by id')).rows.map((r) => r.name_ar)).toEqual(SEED_PLANS.map((p) => p.nameAr));
      expect((await c.query('select key, name_ar from roles order by id')).rows).toEqual(ROLES_THEN.map((r) => ({ key: r.key, name_ar: r.nameAr })));
      expect((await c.query('select wa_absence_template, wa_due_template, name_ar from center_settings')).rows)
        .toEqual([{ wa_absence_template: null, wa_due_template: null, name_ar: 'مركز النور' }]);

      // only those texts changed: ids, money, keys, permissions, flags and every other column are as they were
      const strip = (rows: unknown[], cols: string[]) => rows.map((r) => Object.fromEntries(Object.entries(r as object).filter(([k]) => !cols.includes(k))));
      expect(strip(after['grades']!, ['name_ar', 'short_ar'])).toEqual(strip(before['grades']!, ['name_ar', 'short_ar']));
      expect(strip(after['payment_plans']!, ['name_ar'])).toEqual(strip(before['payment_plans']!, ['name_ar']));
      expect(strip(after['roles']!, ['name_ar'])).toEqual(strip(before['roles']!, ['name_ar']));
      expect(strip(after['center_settings']!, ['wa_absence_template', 'wa_due_template'])).toEqual(strip(before['center_settings']!, ['wa_absence_template', 'wa_due_template']));

      // idempotent
      await migrate(c);
      expect(await snapshot(c)).toEqual(after);
    });
  });

  it('leaves what a center edited or created, and never makes a duplicate name', async () => {
    await scratch(async (c) => {
      await seedOld(c);
      // edited by the center
      await c.query(`update grades set short_ar = 'تالتة ث' where stage = 'secondary' and level = 3`);
      await c.query(`update grades set name_ar = 'KG أولى (صباحي)' where stage = 'kg' and level = 1`);
      await c.query(`update roles set name_ar = 'المدير العام' where key = 'admin'`);
      // created by the center: same old texts, but not the seeded row (other stage / type / a custom role)
      await c.query(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('other', 2, 'روضة تانية', 'تانية ثانوي', 90)`);
      await c.query(`insert into payment_plans (name_ar, type, amount) values ('الكورس كامل', 'monthly', 100), ('الكورس كامل - صيفي', 'full_course', 900)`);
      await c.query(`insert into roles (key, name_ar, is_system) values ('reception', 'مدير', false)`);
      // the new name exists already: the old one is not renamed into a duplicate
      await c.query(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('secondary', 1, 'الصف الأول الثانوي - لغات', 'الأول الثانوي', 95)`);
      await c.query(`insert into payment_plans (name_ar, type, amount) values ('الدورة كاملة', 'full_course', 3000)`);

      await migrate(c);

      const grade = async (where: string) => (await c.query(`select name_ar, short_ar from grades where ${where}`)).rows;
      expect(await grade(`stage = 'secondary' and level = 3`)).toEqual([{ name_ar: 'الصف الثالث الثانوي', short_ar: 'تالتة ث' }]);
      expect(await grade(`stage = 'kg' and level = 1`)).toEqual([{ name_ar: 'KG أولى (صباحي)', short_ar: 'KG1' }]);
      expect(await grade(`stage = 'kg' and level = 2`)).toEqual([{ name_ar: 'رياض الأطفال - المستوى الثاني', short_ar: 'KG2' }]);
      expect(await grade(`stage = 'other'`)).toEqual([{ name_ar: 'روضة تانية', short_ar: 'تانية ثانوي' }]);
      expect(await grade(`stage = 'secondary' and level = 2`)).toEqual([{ name_ar: 'الصف الثاني الثانوي', short_ar: 'الثاني الثانوي' }]);
      // «أولى ثانوي» stays: another grade already has «الأول الثانوي»
      expect(await grade(`stage = 'secondary' and level = 1 order by sequence`)).toEqual([
        { name_ar: 'الصف الأول الثانوي', short_ar: 'أولى ثانوي' },
        { name_ar: 'الصف الأول الثانوي - لغات', short_ar: 'الأول الثانوي' },
      ]);
      // «الكورس كامل» stays everywhere: the center has its own «الدورة كاملة» already
      expect((await c.query(`select name_ar, type from payment_plans where name_ar like '%كامل%' order by id`)).rows).toEqual([
        { name_ar: 'الكورس كامل', type: 'full_course' },
        { name_ar: 'الكورس كامل', type: 'monthly' },
        { name_ar: 'الكورس كامل - صيفي', type: 'full_course' },
        { name_ar: 'الدورة كاملة', type: 'full_course' },
      ]);
      const roles = Object.fromEntries((await c.query('select key, name_ar from roles')).rows.map((r) => [r.key, r.name_ar]));
      expect(roles).toMatchObject({ admin: 'المدير العام', reception: 'مدير', owner: 'المالك', secretary: 'السكرتير' });
    });
  });

  it('resets a WhatsApp template only when it is the old default (line endings and outer spaces aside)', async () => {
    const cases: { stored: string | null; expected: string | null }[] = [
      { stored: `  ${OLD_TEMPLATE.absence.replace(/\n/g, '\r\n')}\n`, expected: null },
      { stored: OLD_TEMPLATE.absence.replace('يا فندم', 'يا افندم'), expected: OLD_TEMPLATE.absence.replace('يا فندم', 'يا افندم') },
      { stored: 'غاب {student} اليوم', expected: 'غاب {student} اليوم' },
      { stored: null, expected: null },
    ];
    for (const k of cases) {
      await scratch(async (c) => {
        await seedOld(c, { absence: k.stored, due: OLD_TEMPLATE.absence });
        await migrate(c);
        const [s] = (await c.query('select wa_absence_template, wa_due_template from center_settings')).rows;
        // the absence default in the dues slot is not the dues default: it stays
        expect(s).toEqual({ wa_absence_template: k.expected, wa_due_template: OLD_TEMPLATE.absence });
      });
    }
  });
});
