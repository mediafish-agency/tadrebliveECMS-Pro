/**
 * Phase 11 (W2, docs/PHASE11-PLAN.md «W2: help»): the numbered steps of the help articles 26–33 and the pictures of the
 * «التعلّم» articles 21, 23, 24 and 25 (cms/seed/content/help.ts slugs), plus the share image of the new help category
 * «التعلّم» (`og.help.learning`). Keys `help.<slug>.step<n>`; the step's number is the one drawn on the red ring.
 *
 *   26 master-data                        «البيانات الأساسية: المدرسون والمواد والصفوف والقاعات»
 *   27 student-page                       «صفحة الطالب: البيانات والتبويبات والاشتراك في المجموعات»
 *   28 lists-filters-export               «القوائم: البحث والتصفية والتجميع والمفضلة والتصدير»
 *   29 import-other-data                  «استيراد المجموعات والبيانات الأساسية وخطط الدفع»
 *   30 reception-tabs                     «شاشة الاستقبال: الحضور والتسميع والواجب والاختبارات»
 *   31 center-domain                      «رابط المركز والنطاق الخاص»
 *   32 my-settings-and-devices            «إعداداتي وأجهزتي وكلمة المرور»
 *   33 learning-for-students-and-guardians «التعلّم للطلاب وأولياء الأمور»
 *
 * A shot that changes data acts on what is its view's own (a student of its own for a PIN, a domain added once, a pin
 * taken off again in `after`), so the four views never meet each other's changes.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { API, type AttendanceSheet } from '@ecms/shared';
import { ImportWizard } from '../../helpers/importer.js';
import { A, DESK, OG_SIZE, OG_VIEW, PHONE, scrollMain, studentCode, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { hostUrl } from '../lib/stage.js';
import { OUT } from '../lib/world.js';
import { HELP_EXTRAS_FILE, type HelpExtrasFacts } from '../../../scripts/showcase/help-extras.js';
import { playLecture } from './learning.js';

/* ------------------------------------------------------------------ helpers of these articles */

const VIEW_NO: Record<string, number> = { 'ar-desk': 1, 'en-desk': 2, 'ar-phone': 3, 'en-phone': 4 };
const L = (k: ShotKit) => {
  const f = k.facts.learning;
  if (!f) throw new Error('seed.json has no learning facts: rerun the seed (scripts/showcase/seed.ts)');
  return f;
};

/** The help extras of the seed (scripts/showcase/help-extras.ts): the essay quiz, the student with devices. */
const X = (): HelpExtrasFacts => {
  try {
    return JSON.parse(readFileSync(HELP_EXTRAS_FILE, 'utf8')) as HelpExtrasFacts;
  } catch {
    throw new Error('no .tmp/showcase/help-extras.json: rerun the seed (scripts/showcase/seed.ts) or scripts/showcase/help-extras.ts');
  }
};

/** Opens a bank question by a phrase of its text (the question page). */
async function bankQuestion(k: ShotKit, phrase: string): Promise<void> {
  await k.go(A('/learning/bank'));
  await k.tid('lrn-bank-row').first().waitFor();
  await k.page.locator('[data-testid="lrn-bank-row"]').filter({ hasText: phrase }).first().locator('a').first().click();
  await k.tid('lrn-question-save').waitFor({ timeout: 20_000 });
  await k.settle();
}

/** A text lesson's editor with one of its tools' windows open. */
async function editorTool(k: ShotKit, tool: string, shown: string): Promise<void> {
  await k.go(A(`/learning/lessons/${L(k).lessons.series}`));
  await k.page.locator('.lrn-editor').first().waitFor();
  await k.page.locator('.lrn-editor .ProseMirror').first().click();
  await k.page.keyboard.press('Control+End');
  await open(k, tid(`lrn-editor-tool-${tool}`), shown);
}

/** Students of the views' own, never a learner of the seed nor a student another shot reserves (seed.json). */
const OWN: Record<'pin21' | 'pin33', Record<string, number>> = {
  pin21: { 'ar-desk': 30, 'en-desk': 31 },
  pin33: { 'ar-desk': 32, 'en-desk': 33 },
};
const own = (k: ShotKit, what: keyof typeof OWN): number => {
  const id = OWN[what][k.view];
  if (!id) throw new Error(`no ${what} student for ${k.view}`);
  return id;
};

/** Opens a dialog or a menu by a click and waits for it. */
async function open(k: ShotKit, trigger: string, shown: string): Promise<void> {
  await k.page.locator(trigger).first().click();
  await k.page.locator(shown).first().waitFor({ state: 'visible', timeout: 20_000 });
  await k.settle();
  await k.page.waitForTimeout(300);
}

/** The rows of today's physics 12 register (the session running at the scene's 10:30). */
async function physicsToday(k: ShotKit): Promise<AttendanceSheet['rows']> {
  const api = await k.owner();
  const sheet = await api.get<AttendanceSheet>(API.attendance.sheet(k.facts.today['phys12']!));
  return sheet.rows.filter((r) => !r.guest);
}

/** Scans a student at the reception screen (their code typed into the search box, then Enter). */
async function posOpen(k: ShotKit, studentId: number): Promise<void> {
  await k.tid('pos-scan').fill(await studentCode(k, studentId));
  await k.tid('pos-scan').press('Enter');
  await k.tid('pos-card').waitFor();
  await k.settle();
}

/** A small, fictitious workbook (Arabic headers, the app's own labels: the wizard maps them by itself). */
async function workbook(k: ShotKit, name: string, sheet: string, header: string[], rows: (string | number)[][]): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet, { views: [{ rightToLeft: true }] });
  ws.addRow(header);
  for (const r of rows) ws.addRow(r);
  const dir = resolve(OUT, 'fixtures', k.view);
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${name}.xlsx`);
  await wb.xlsx.writeFile(file);
  return file;
}

/** New groups for the center's real subjects, teachers, grades, rooms and plans (reviewed, never imported). */
const groupsXlsx = (k: ShotKit) => workbook(k, k.t('مجموعات العام الجديد', 'new-groups'), 'المجموعات',
  ['اسم المجموعة', 'المادة', 'المدرس', 'الصف الدراسي', 'القاعة', 'السعة', 'تاريخ البداية', 'خطة الدفع'],
  [
    ['رياضيات الأول الثانوي', 'الرياضيات', 'أحمد سمير', 'الصف الأول الثانوي', 'القاعة 1', 24, '01/11/2026', 'اشتراك شهري'],
    ['فيزياء الأول الثانوي', 'الفيزياء', 'منى عبد الله', 'الصف الأول الثانوي', 'القاعة 2', 20, '01/11/2026', 'اشتراك شهري'],
    ['اللغة الإنجليزية الأول الثانوي', 'اللغة الإنجليزية', 'كريم فؤاد', 'الصف الأول الثانوي', 'القاعة 3', 20, '01/11/2026', 'بالحصة'],
  ]);

/** Teachers for the trial twin (a mobile of their own per view: a rerun matches them, never duplicates them). */
const teachersXlsx = (k: ShotKit) => workbook(k, k.t('المدرسون', 'teachers'), 'المدرسون',
  ['اللقب', 'اسم المدرس', 'الاسم بالإنجليزية', 'رقم المحمول'],
  [
    ['أستاذ', 'محمود الشريف', 'Mahmoud El-Sherif', `010000005${VIEW_NO[k.view]}1`],
    ['أستاذة', 'سارة النجار', 'Sara El-Naggar', `010000005${VIEW_NO[k.view]}2`],
    ['أستاذ', 'ياسر عبد الحميد', 'Yasser Abdel-Hamid', `010000005${VIEW_NO[k.view]}3`],
    ['أستاذة', 'دينا فاروق', 'Dina Farouk', `010000005${VIEW_NO[k.view]}4`],
  ]);

/** The student page's «التعلّم» tab with a PIN just issued (a reset when one was issued before: confirmed). */
async function issuePin(k: ShotKit, studentId: number): Promise<void> {
  await k.go(A(`/m/student/${studentId}`));
  await k.tid('form-tab-learning').click();
  await k.tid('lrn-student-issue-pin').waitFor();
  await k.settle();
  await k.tid('lrn-student-issue-pin').click();
  const ok = k.tid('confirm-ok');
  await ok.or(k.tid('lrn-student-slip')).first().waitFor({ timeout: 20_000 });
  if (await ok.isVisible()) await ok.click();
  await k.tid('lrn-student-slip').waitFor({ timeout: 20_000 });
  await k.settle();
}

/** The printed sign-in slips of the student just issued a PIN (the PIN is in memory only: the same tab, by the button). */
async function printSlips(k: ShotKit, studentId: number): Promise<void> {
  await issuePin(k, studentId);
  await k.tid('lrn-student-slip-print').click();
  await k.tid('lrn-print-slip').first().waitFor({ timeout: 20_000 });
  await k.settle();
}

/** The custom domain a center adds (the UI's own example: `center.example.com`); adding it again returns the same row. */
const DOMAIN = 'center.example.com';
async function withDomain(k: ShotKit): Promise<void> {
  if (!(await k.tid(`domain-${DOMAIN}`).isVisible().catch(() => false))) {
    await k.tid('domain-input').locator('input').first().fill(DOMAIN).catch(async () => k.tid('domain-input').fill(DOMAIN));
    await k.tid('domain-add').click();
    await k.tid(`domain-${DOMAIN}`).waitFor({ timeout: 20_000 });
  }
  await k.tid(`domain-verification-${DOMAIN}`).waitFor({ timeout: 20_000 });
  // the A record's value is the stack's own address (127.0.0.1), never production's: that optional row is left out
  await k.page.evaluate(() => document.querySelectorAll('section.verify .alt').forEach((e) => e.remove()));
  await k.settle();
}

const og = (key: string, s: Omit<Shot, 'key' | 'views' | 'viewport'>): Shot => ({ key, views: OG_VIEW, viewport: OG_SIZE, ...s });

/* ------------------------------------------------------------------ the steps */

export const HELP_SHOTS_C: Shot[] = [
  /* ================= 26 master-data «البيانات الأساسية» */
  {
    key: 'help.master-data.step1', role: 'owner', path: A('/m/teacher'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { if (!(await k.tid('nav-teacher').isVisible())) await k.tid('nav-group-master').click(); await k.settle(); },
    highlights: [{ target: tid('nav-group-master'), step: 1 }, { target: tid('cp-new'), step: 2 }],
    alt: { ar: '«البيانات الأساسية» ← «المدرسون»: كل مدرس بكوده ولقبه واسمه ورقم محموله، وزر «جديد»', en: 'Master data → Teachers: each teacher’s code, title, name and mobile, and the New button' },
  },
  {
    key: 'help.master-data.step2', role: 'owner', path: A('/m/teacher/new'), views: DESK, wait: tid('form-root'),
    prepare: async (k) => {
      await k.tid('field-nameAr').locator('input').first().fill('محمود الشريف');
      await k.tid('field-phone').locator('input').first().fill('01000000025');
      await k.settle();
    },
    highlights: [{ target: tid('field-nameAr') }, { target: tid('form-save'), step: 2 }],
    alt: { ar: 'مدرس جديد: اللقب واسم المدرس ورقم المحمول، ثم «حفظ»', en: 'A new teacher: title, name and mobile, then Save' },
  },
  {
    key: 'help.master-data.step3', role: 'owner', path: A('/m/subject'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('list-table'), step: 3 }],
    alt: { ar: '«المواد»: كود كل مادة واسمها بالعربية والإنجليزية', en: 'Subjects: each subject’s code and its Arabic and English names' },
  },
  {
    key: 'help.master-data.step4', role: 'owner', path: A('/m/grade'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('list-table'), step: 4 }],
    alt: { ar: '«الصفوف الدراسية» بمراحلها: من رياض الأطفال إلى الثانوية', en: 'Grades with their stages, from kindergarten to secondary' },
  },
  {
    key: 'help.master-data.step5', role: 'owner', path: A('/m/room'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('list-table'), step: 5 }],
    alt: { ar: '«القاعات»: اسم كل قاعة وسعتها', en: 'Rooms: each room’s name and capacity' },
  },

  /* ================= 27 student-page «صفحة الطالب» */
  {
    key: 'help.student-page.step1', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    highlights: [{ target: tid('cards-print-student'), step: 1 }, { target: tid('form-tab-basic'), step: 2 }],
    alt: { ar: 'صفحة الطالب: الاسم والكود والحالة، و«طباعة بطاقة الطالب»، وتبويب «البيانات الأساسية»', en: 'The student page: name, code and status, Print student card, and the Basic info tab' },
  },
  {
    key: 'help.student-page.step2', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-guardian').click(); await k.settle(); },
    highlights: [{ target: tid('field-guardianPhone'), step: 3 }],
    alt: { ar: 'تبويب «ولي الأمر»: الاسم ورقم المحمول الذي تصله رسائل الغياب والمستحقات', en: 'The Guardian tab: the name and the mobile that receives absence and dues messages' },
  },
  {
    key: 'help.student-page.step3', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-groups').click(); await k.tid('group-enroll').waitFor(); await k.settle(); },
    highlights: [{ target: tid('group-enroll'), step: 4 }],
    alt: { ar: 'تبويب «المجموعات»: اشتراكات الطالب، وزر «إضافة إلى مجموعة»', en: 'The Groups tab: the student’s enrollments, and Add to group' },
  },
  {
    key: 'help.student-page.step4', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => {
      await k.tid('form-tab-groups').click();
      await k.tid('group-enroll').waitFor();
      await open(k, tid('group-enroll'), 'tui-dialog, [role="dialog"]');
      // math 12-B: the student's grade, a group they are not in (the seats line shows; nothing is saved)
      await k.page.locator('tui-dialog input, [role="dialog"] input').first().click();
      await k.page.locator('[data-testid^="m2o-option-"]').filter({ hasText: '(ب)' }).first().click();
      await k.settle();
    },
    alt: { ar: 'نافذة «إضافة الطالب إلى مجموعة»: اختيار المجموعة والأماكن المتاحة فيها', en: 'The Add the student to a group window: choosing the group and its free seats' },
  },
  {
    key: 'help.student-page.step5', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-attendance').click(); await k.settle(); },
    highlights: [{ target: tid('form-tab-attendance'), step: 5 }],
    alt: { ar: 'تبويب «الحضور»: عدد مرات الحضور والغياب ونسبة الحضور وسجل كل حصة', en: 'The Attendance tab: present and absent counts, the attendance rate and every session' },
  },
  {
    key: 'help.student-page.step6', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-marks').click(); await k.tid('marks-student-tab').waitFor(); await k.settle(); },
    highlights: [{ target: tid('marks-link'), step: 6 }],
    alt: { ar: 'تبويب «الدرجات»: رابط النتائج ونتائج الاختبارات', en: 'The Marks tab: the results link and the exam results' },
  },
  {
    key: 'help.student-page.step7', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-billing').click(); await k.tid('pay-collect').waitFor(); await k.settle(); },
    highlights: [{ target: tid('pay-collect'), step: 7 }],
    alt: { ar: 'تبويب «خطة الدفع والمدفوعات»: المستحق والمدفوعات، وزر «تحصيل دفعة»', en: 'The Plan & payments tab: what is due and the payments, and Receive payment' },
  },
  {
    key: 'help.student-page.step8', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['portalChild']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-portal').click(); await k.tid('portal-add-contact').waitFor(); await k.settle(); },
    highlights: [{ target: tid('portal-add-contact'), step: 8 }],
    alt: { ar: 'تبويب «البوابة»: الأرقام التي تدخل البوابة، و«إضافة رقم محمول إضافي»', en: 'The Portal tab: the numbers that sign in to the portal, and Add an extra mobile number' },
  },

  /* ================= 28 lists-filters-export «القوائم» */
  {
    key: 'help.lists-filters-export.step1', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { await k.tid('cp-search').click(); await k.page.keyboard.type(k.t('محمد', 'Mohamed')); await k.tid('cp-suggestion-0').waitFor(); await k.settle(); },
    highlights: [{ target: tid('cp-search'), step: 1 }],
    alt: { ar: 'البحث في الطلاب: اختيار الحقل الذي يُبحث فيه عن الكلمة', en: 'Searching students: choosing the field to search for the word' },
  },
  {
    key: 'help.lists-filters-export.step2', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { await open(k, tid('cp-toggle'), tid('cp-filter-overdue')); },
    highlights: [{ target: tid('cp-filter-overdue'), step: 2 }, { target: '[data-testid^="cp-groupby-"]', step: 3 }],
    alt: { ar: '«التصفية والتجميع والمفضلة»: تصفيات جاهزة مثل «متأخر في السداد»، و«التجميع حسب»', en: 'Filters, group by and favorites: ready filters such as Overdue, and Group by' },
  },
  {
    key: 'help.lists-filters-export.step3', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await open(k, tid('cp-toggle'), tid('cp-groupby-gradeId'));
      await k.tid('cp-groupby-gradeId').click();
      await k.page.keyboard.press('Escape');
      await k.tid('list-group-0').waitFor();
      await k.settle();
    },
    highlights: [{ target: tid('list-group-0'), step: 3 }],
    alt: { ar: 'الطلاب مجمّعين حسب الصف الدراسي: عدد كل صف ومجموع مستحقاته', en: 'Students grouped by grade: each grade’s count and the sum of its dues' },
  },
  {
    key: 'help.lists-filters-export.step4', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await open(k, tid('cp-toggle'), tid('cp-filter-overdue'));
      await k.tid('cp-filter-overdue').click();
      await k.settle();
      await open(k, tid('cp-save-favorite'), tid('cp-favorite-name'));
      await k.tid('cp-favorite-name').locator('input').first().fill(k.t('المتأخرون في السداد', 'Behind on payments')).catch(async () => k.tid('cp-favorite-name').fill(k.t('المتأخرون في السداد', 'Behind on payments')));
      await k.settle();
    },
    highlights: [{ target: tid('cp-favorite-submit'), step: 4 }],
    alt: { ar: '«حفظ البحث الحالي»: اسم البحث، وجعله البحث الافتراضي، ومشاركته مع المركز', en: 'Save current search: its name, opening it by default, and sharing it with the center' },
  },
  {
    key: 'help.lists-filters-export.step5', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { await open(k, tid('cp-actions'), tid('cp-export')); await open(k, tid('cp-export'), tid('export-dialog')); },
    highlights: [{ target: tid('export-submit'), step: 5 }],
    alt: { ar: 'نافذة التصدير: السجلات والأعمدة وصيغة البيانات ونوع الملف', en: 'The export window: the records, the columns, the data format and the file type' },
  },
  {
    key: 'help.lists-filters-export.step6', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await open(k, tid('cp-toggle'), tid('cp-filter-overdue'));
      await k.tid('cp-filter-overdue').click();
      await k.page.keyboard.press('Escape');
      await k.settle();
      await k.tid('pin-toggle').click();
      await k.page.waitForTimeout(800);
      if (!(await k.tid('nav-pin-0').isVisible())) await k.tid('nav-favorites').click();
      await k.tid('nav-pin-0').waitFor({ timeout: 20_000 });
      await k.settle();
    },
    // the pin is the owner's own setting: taken off again, so no other shot shows it in the menu
    after: async (k) => {
      const api = await k.owner();
      const me = await api.get<{ nav?: { pins?: unknown[] } }>('/api/settings/me');
      if (me.nav?.pins?.length) await api.patch('/api/settings/me', { nav: { ...me.nav, pins: [] } });
    },
    highlights: [{ target: tid('pin-toggle'), step: 6 }, { target: tid('nav-pin-0') }],
    alt: { ar: '«تثبيت في القائمة»: القائمة المصفّاة تظهر في «المفضلة» أسفل القائمة الجانبية', en: 'Pin to the menu: the filtered list appears under Favorites at the bottom of the side menu' },
  },

  /* ================= 29 import-other-data «استيراد البيانات الأخرى» */
  {
    key: 'help.import-other-data.step1', role: 'owner', path: A('/m/group'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { await open(k, tid('cp-actions'), tid('cp-import')); },
    highlights: [{ target: tid('cp-import'), step: 1 }],
    alt: { ar: 'قائمة «المجموعات»: «إجراءات» ← «استيراد من إكسل»', en: 'The Groups list: Actions → Import from Excel' },
  },
  {
    key: 'help.import-other-data.step2', role: 'trial-owner', path: '/m/teacher/import', views: DESK, wait: tid('import-file'),
    highlights: [{ target: tid('import-file'), step: 2 }],
    alt: { ar: '«المدرسون: استيراد من ملف إكسل»: رفع الملف و«تنزيل نموذج إكسل»', en: 'Import teachers from Excel: uploading the file and Download Excel template' },
  },
  {
    key: 'help.import-other-data.step3', role: 'owner', path: A('/m/group/import'), views: DESK, wait: tid('import-file'),
    prepare: async (k) => {
      const w = new ImportWizard(k.page, `${hostUrl('center')}/admin`, 'group');
      await w.upload(await groupsXlsx(k));
      await k.settle();
    },
    highlights: [{ target: tid('import-map-1'), step: 3 }],
    alt: { ar: 'ربط أعمدة ملف المجموعات: المادة والمدرس والصف وخطة الدفع، و«المطابقة بـ» لكل منها', en: 'Mapping the groups file’s columns: subject, teacher, grade and payment plan, each with Match by' },
  },
  {
    key: 'help.import-other-data.step4', role: 'owner', path: A('/m/group/import'), views: DESK, wait: tid('import-file'),
    prepare: async (k) => {
      const w = new ImportWizard(k.page, `${hostUrl('center')}/admin`, 'group');
      await w.upload(await groupsXlsx(k));
      await w.validate();
      await k.settle();
    },
    highlights: [{ target: tid('import-commit'), step: 4 }],
    alt: { ar: 'مراجعة ملف المجموعات قبل الاستيراد: الصفوف السليمة وما سيُضاف', en: 'Reviewing the groups file before the import: the valid rows and what will be added' },
  },
  {
    key: 'help.import-other-data.step5', role: 'trial-owner', path: '/m/teacher/import', views: DESK, wait: tid('import-file'),
    prepare: async (k) => {
      const w = new ImportWizard(k.page, hostUrl('trial'), 'teacher');
      await w.upload(await teachersXlsx(k));
      await w.validate();
      await w.commit();
      await k.settle();
    },
    highlights: [{ target: `${tid('import-created-count')} >> xpath=..`, step: 5 }],
    alt: { ar: 'انتهاء استيراد المدرسين: عدد ما أُضيف وما حُدّث', en: 'The teachers import done: how many were added and updated' },
  },

  /* ================= 30 reception-tabs «تبويبات شاشة الاستقبال» */
  {
    key: 'help.reception-tabs.step1', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => {
      const waiting = (await physicsToday(k)).filter((r) => r.status === null);
      await posOpen(k, waiting[VIEW_NO[k.view]! % waiting.length]!.studentId);
      await k.tid('pos-tab-attendance').click();
      await k.tid(`pos-checkin-${k.facts.today['phys12']}`).waitFor();
      await k.settle();
    },
    // the phase chip is the server's, by the real clock (the page's is the scene's 10:30): left out of the picture
    hide: ['article.tile span.phase'],
    highlights: (k) => [{ target: tid('pos-tab-attendance'), step: 1 }, { target: tid(`pos-checkin-${k.facts.today['phys12']}`) }],
    alt: { ar: 'تبويب «الحضور» بعد مسح البطاقة: حصة اليوم وحالتها، وزر «تسجيل الحضور»', en: 'The Attendance tab after a scan: today’s session and its phase, and Check in' },
  },
  {
    key: 'help.reception-tabs.step2', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => {
      const waiting = (await physicsToday(k)).filter((r) => r.status === null);
      await posOpen(k, waiting[VIEW_NO[k.view]! % waiting.length]!.studentId);
      await k.tid('pos-tab-attendance').click();
      await k.page.getByRole('button', { name: k.t('حصة مجموعة أخرى', 'Another group’s session') }).first().click();
      await k.settle();
    },
    hide: ['article.tile span.phase'],
    highlights: (k) => [{ target: `xpath=//button[normalize-space()="${k.t('حصة مجموعة أخرى', 'Another group’s session')}"]`, step: 2 }],
    alt: { ar: '«حصص اليوم في المجموعات الأخرى» لتسجيل حضور طالب في حصة مجموعة أخرى', en: 'Today’s sessions in other groups, to check a student in to another group’s session' },
  },
  {
    key: 'help.reception-tabs.step3', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => {
      const present = (await physicsToday(k)).filter((r) => r.status === 'present');
      await posOpen(k, present[VIEW_NO[k.view]! % present.length]!.studentId);
      await k.tid('pos-tab-marks').click();
      const sid = k.facts.today['phys12'];
      await k.tid(`pos-score-recitation-${sid}`).waitFor();
      await k.tid(`pos-score-recitation-${sid}`).locator('input').first().fill('9').catch(async () => k.tid(`pos-score-recitation-${sid}`).fill('9'));
      await k.settle();
    },
    highlights: (k) => [{ target: tid('pos-tab-marks'), step: 3 }, { target: tid(`pos-score-save-${k.facts.today['phys12']}`) }],
    alt: { ar: 'تبويب «التسميع والواجب»: درجة التسميع ودرجة الواجب من الدرجة العظمى، ثم «حفظ»', en: 'The Recitation & homework tab: the recitation and homework scores out of the maximum, then Save' },
  },
  {
    key: 'help.reception-tabs.step4', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => {
      const present = (await physicsToday(k)).filter((r) => r.status === 'present');
      await posOpen(k, present[(VIEW_NO[k.view]! + 2) % present.length]!.studentId);
      await k.tid('pos-tab-exams').click();
      await k.page.locator('[data-testid^="pos-exam-score-"]').first().waitFor();
      await k.settle();
    },
    highlights: [{ target: tid('pos-tab-exams'), step: 4 }, { target: '[data-testid^="pos-exam-save-"]' }],
    alt: { ar: 'تبويب «الاختبارات»: اختبارات الطالب الحديثة، والدرجة و«غائب» و«ملاحظة»', en: 'The Exams tab: the student’s recent exams, with the score, Absent and Note' },
  },

  /* ================= 31 center-domain «رابط المركز والنطاق الخاص» */
  {
    key: 'help.center-domain.step1', role: 'owner', path: A('/settings/center/domain'), views: DESK, wait: tid('center-primary-domain'),
    highlights: [{ target: tid('center-primary-domain'), step: 1 }, { target: tid('domain-input'), step: 2 }],
    alt: { ar: '«إعدادات المركز» ← «النطاق»: رابط المركز الذي لا يتغير، وخانة «إضافة نطاق»', en: 'Center settings → Domain: the center link that never changes, and Add domain' },
  },
  {
    key: 'help.center-domain.step2', role: 'owner', path: A('/settings/center/domain'), views: DESK, wait: tid('center-primary-domain'),
    prepare: async (k) => { await withDomain(k); await scrollMain(k, tid(`domain-verification-${DOMAIN}`), 24); },
    highlights: [
      { target: 'xpath=//*[starts-with(@data-testid,"domain-txt-value-")]/ancestor::div[contains(concat(" ",@class," ")," record ")][1]', step: 3 },
      { target: 'xpath=//*[starts-with(@data-testid,"domain-cname-")]/ancestor::div[contains(concat(" ",@class," ")," record ")][1]', step: 4 },
    ],
    alt: { ar: 'سجلات DNS للنطاق الجديد: سجل TXT للتحقق، وسجل CNAME يوجّه النطاق إلى رابط المركز', en: 'The new domain’s DNS records: a TXT record for the check, and a CNAME record pointing it at the center link' },
  },
  {
    key: 'help.center-domain.step3', role: 'owner', path: A('/settings/center/domain'), views: DESK, wait: tid('center-primary-domain'),
    prepare: async (k) => { await withDomain(k); await scrollMain(k, tid('domain-list'), 24); },
    highlights: [{ target: '[data-testid^="domain-verify-"]', step: 5 }],
    alt: { ar: 'النطاق «في انتظار DNS»، وزر «تحقق» بعد إنشاء السجلات', en: 'The domain Waiting for DNS, and Verify once the records exist' },
  },

  /* ================= 32 my-settings-and-devices «إعداداتي وأجهزتي» */
  {
    key: 'help.my-settings-and-devices.step1', role: 'owner', path: A('/'), views: DESK, wait: tid('user-menu'),
    prepare: async (k) => { await open(k, tid('user-menu'), tid('menu-my-settings')); },
    highlights: [{ target: tid('menu-my-settings'), step: 1 }],
    alt: { ar: 'قائمة الحساب: «إعداداتي»', en: 'The account menu: My settings' },
  },
  {
    key: 'help.my-settings-and-devices.step2', role: 'owner', path: A('/settings/me'), views: DESK, wait: tid('settings-save'),
    highlights: [{ target: tid('settings-lang'), step: 2 }, { target: tid('settings-theme-dark'), step: 3 }],
    alt: { ar: '«إعداداتي»: لغة البرنامج وشكل الأرقام، والوضع الفاتح أو الداكن', en: 'My settings: the interface language and the numerals, and the light or dark theme' },
  },
  {
    key: 'help.my-settings-and-devices.step3', role: 'owner', path: A('/settings/me'), views: DESK, wait: tid('settings-save'),
    prepare: async (k) => { await scrollMain(k, tid('settings-page-size'), 160); },
    highlights: [{ target: tid('settings-sidebar') }, { target: tid('settings-page-size'), step: 4 }],
    alt: { ar: 'تصغير القائمة الجانبية، وعدد السجلات في الصفحة، والصفحة الافتتاحية', en: 'The collapsed side menu, records per page and the landing page' },
  },
  {
    key: 'help.my-settings-and-devices.step4', role: 'owner', path: A('/settings/me'), views: DESK, wait: tid('devices-panel'),
    prepare: async (k) => { await scrollMain(k, tid('devices-panel'), 24); },
    highlights: [{ target: tid('devices-current') }, { target: tid('devices-revoke-others'), step: 5 }],
    alt: { ar: '«أجهزتي»: المتصفحات التي دخلت بحسابك، و«تسجيل الخروج من الأجهزة الأخرى»', en: 'My devices: the browsers signed in with your account, and Sign out of other devices' },
  },
  {
    key: 'help.my-settings-and-devices.step5', role: 'owner', path: A('/settings/me'), views: DESK, wait: tid('change-password'),
    prepare: async (k) => { await open(k, tid('change-password'), tid('pwd-current')); },
    highlights: [{ target: tid('pwd-current'), step: 6 }],
    alt: { ar: 'نافذة «تغيير كلمة المرور»: الحالية والجديدة وتأكيدها', en: 'The Change password window: the current one, the new one and its confirmation' },
  },
  {
    key: 'help.my-settings-and-devices.step6', role: 'public', path: A('/login'), views: DESK, wait: tid('login-forgot'),
    highlights: [{ target: tid('login-forgot'), step: 7 }],
    alt: { ar: 'صفحة دخول المركز: «نسيت كلمة المرور؟» لمالك المركز', en: 'The center’s sign-in page: Forgot your password? for the center’s owner' },
  },
  {
    key: 'help.my-settings-and-devices.step7', role: 'public', path: A('/forgot-password'), views: DESK, wait: tid('forgot-mobile'),
    prepare: async (k) => { await k.tid('forgot-mobile').locator('input').first().fill('01000000010').catch(async () => k.tid('forgot-mobile').fill('01000000010')); await k.settle(); },
    highlights: [{ target: tid('forgot-send'), step: 7 }],
    alt: { ar: '«نسيت كلمة المرور؟»: رقم محمول المالك، ثم «إرسال الرمز»', en: 'Forgot your password?: the owner’s mobile number, then Send the code' },
  },
  {
    key: 'help.my-settings-and-devices.step8', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    prepare: async (k) => { await open(k, `[data-testid^="user-actions-"]:visible >> nth=0`, tid('confirm-ok') + ', [role="menu"], tui-dropdown'); },
    highlights: (k) => [{ target: `xpath=//*[normalize-space()="${k.t('كلمة مرور جديدة', 'New password')}"]/ancestor-or-self::button[1]`, step: 8 }],
    alt: { ar: '«المستخدمون»: «كلمة مرور جديدة» و«الأجهزة» من إجراءات المستخدم', en: 'Users: New password and Devices in a user’s actions' },
  },

  /* ================= 33 learning-for-students-and-guardians «التعلّم للطلاب وأولياء الأمور» */
  {
    key: 'help.learning-for-students-and-guardians.step1', role: 'owner', path: A('/'), views: DESK, wait: tid('user-menu'),
    prepare: async (k) => { await printSlips(k, own(k, 'pin33')); },
    crop: { kind: 'selector', selector: `${tid('lrn-print-slip')} >> nth=0`, pad: 24 },
    alt: { ar: 'ورقة بيانات الدخول إلى التعلّم: اسم الطالب وكوده والرقم السري، ورمز QR لصفحة الدخول', en: 'The learning sign-in slip: the student’s name, code and PIN, and a QR code to the sign-in page' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step2', role: 'guardian', path: '/portal/login', views: PHONE, wait: tid('learn-code-login'),
    highlights: [{ target: tid('learn-code-login'), step: 2 }],
    alt: { ar: 'صفحة الدخول إلى البوابة: «الدخول بكود الطالب» تحت الدخول برقم المحمول', en: 'The portal’s sign-in page: Sign in with a student code under the mobile sign-in' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step3', role: 'guardian', path: '/portal/login', views: PHONE, wait: tid('learn-code-login'),
    prepare: async (k) => {
      const me = L(k).learners[`learn.${k.view}`]!;
      await k.tid('learn-code-login').click();
      await k.tid('learn-code').waitFor();
      await k.tid('learn-code').locator('input').first().fill(me.code).catch(async () => k.tid('learn-code').fill(me.code));
      await k.tid('learn-pin').locator('input').first().fill(me.pin).catch(async () => k.tid('learn-pin').fill(me.pin));
      await k.settle();
    },
    highlights: [{ target: tid('learn-code-submit'), step: 3 }],
    alt: { ar: '«الدخول بكود الطالب»: كود الطالب والرقم السري من الورقة، ثم «تسجيل الدخول»', en: 'Sign in with a student code: the code and the PIN from the slip, then Sign in' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step4', role: 'learner', path: (k) => `/portal/learn/s/${L(k).learners[`learn.${k.view}`]!.studentId}`, views: PHONE, wait: tid('learn-courses'),
    highlights: [{ target: `${tid('learn-course-card')} >> nth=0`, step: 4 }, { target: `${tid('learn-upcoming-quiz')} >> nth=0` }],
    alt: { ar: '«مقرراتي»: المقررات ونسبة الإتمام في كل منها، والاختبارات المتاحة', en: 'My courses: the courses with how much of each is done, and the quizzes open now' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step5', role: 'learner', path: (k) => `/portal/learn/s/${L(k).learners[`learn.${k.view}`]!.studentId}/c/${L(k).courses.physics}`, views: PHONE, wait: tid('learn-course'),
    highlights: [{ target: tid('learn-next'), step: 5 }, { target: `${tid('learn-unit')} >> nth=0` }],
    alt: { ar: 'صفحة المقرر: نسبة الإتمام، و«متابعة التعلّم»، ووحدات المقرر ودروسها', en: 'The course page: how much is done, Continue learning, and the course’s units and lessons' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step6', role: 'learner', path: (k) => `/portal/learn/s/${L(k).learners[`learn.${k.view}`]!.studentId}/q/${L(k).quizzes.quick}`, views: PHONE, wait: tid('learn-quiz-intro'),
    highlights: [{ target: tid('learn-quiz-start'), step: 6 }, { target: tid('learn-quiz-previous') }],
    alt: { ar: 'صفحة الاختبار: عدد الأسئلة والمدة والمحاولات، و«بدء الاختبار»، والمحاولات السابقة بدرجاتها', en: 'The quiz page: questions, time and attempts, Start the quiz, and the earlier attempts with their scores' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step7', role: 'learner', path: (k) => `/portal/learn/s/${L(k).learners[`learn.${k.view}`]!.studentId}/l/${L(k).lessons.lecture}`, views: PHONE, wait: tid('learn-player-start'),
    prepare: async (k) => { await playLecture(k, 10); await scrollMain(k, tid('learn-player'), 8); },
    highlights: [{ target: tid('learn-player-notice'), step: 7 }],
    alt: { ar: 'درس فيديو محمي على الهاتف، وتحته تنبيه الحماية', en: 'A protected video lesson on a phone, with the protection notice under it' },
  },
  {
    key: 'help.learning-for-students-and-guardians.step8', role: 'guardian', path: '/portal', views: PHONE, wait: tid('portal-phone'),
    prepare: async (k) => {
      // the view's learner's guardian, by a staff sign-in link (help 14), on their student's «التعلّم» tab
      const me = L(k).learners[`learn.${k.view}`]!;
      const api = await k.owner();
      const s = await api.get<{ guardianPhone: string }>(`/api/m/student/${me.studentId}`);
      const phone = s.guardianPhone.startsWith('+20') ? `0${s.guardianPhone.slice(3)}` : s.guardianPhone;
      const link = await api.post<{ url: string }>(API.portalAdmin.links, { studentId: me.studentId, phone });
      await k.page.goto(link.url.replace(/^https?:\/\/[^/]+/, hostUrl('center')));
      const notice = k.tid('portal-notice-accept');
      await notice.or(k.tid(`portal-child-${me.studentId}`)).first().waitFor({ timeout: 30_000 });
      if (await notice.isVisible()) await notice.click();
      await k.go(`/portal/s/${me.studentId}?tab=learning`);
      const learnNotice = k.tid('learn-notice-accept');
      await learnNotice.or(k.tid('learn-guardian-course')).first().waitFor({ timeout: 30_000 });
      if (await learnNotice.isVisible()) await learnNotice.click();
      await k.tid('learn-guardian-course').first().waitFor({ timeout: 30_000 });
      await k.settle();
    },
    highlights: [{ target: `${tid('learn-guardian-course')} >> nth=0`, step: 8 }],
    alt: { ar: 'تبويب «التعلّم» لولي الأمر: تقدّم الطالب في كل مقرر ونتائج اختباراته', en: 'The guardian’s Learning tab: the student’s progress in each course and their quiz results' },
  },

  /* ================= 21 learning «التعلّم: المقررات والاختبارات الإلكترونية» (Phase 11: numbered steps) */
  {
    key: 'help.learning.step1', role: 'owner', path: A('/learning/settings'), views: DESK, wait: tid('lrn-settings'),
    highlights: [{ target: `${tid('lrn-settings')} .req >> nth=1`, step: 1 }, { target: 'fieldset.lrn-set >> nth=0', step: 2 }],
    alt: { ar: '«إعدادات التعلّم»: تشغيل «التعلّم»، وطريقة دخول الطلاب', en: 'Learning settings: turning Learning on, and how students sign in' },
  },
  {
    key: 'help.learning.step2', role: 'owner', path: (k) => A(`/learning/courses/${L(k).courses.physics}`), views: DESK, wait: tid('lrn-course'),
    highlights: [{ target: `${tid('lrn-course-add-lesson')} >> nth=0`, step: 3 }],
    alt: { ar: 'مقرر الفيزياء بوحداته ودروسه، و«إضافة درس» في الوحدة', en: 'The physics course with its units and lessons, and Add lesson in a unit' },
  },
  {
    key: 'help.learning.step3', role: 'owner', path: (k) => A(`/learning/courses/${L(k).courses.physics}`), views: DESK, wait: tid('lrn-course'),
    prepare: async (k) => { await k.tid('lrn-course-tab-access').click(); await k.tid('lrn-course-access-rule').first().waitFor(); await k.settle(); },
    highlights: [{ target: `${tid('lrn-course-access-rule')} >> nth=0`, step: 4 }],
    alt: { ar: 'تبويب الإتاحة في المقرر: قاعدة «طلاب مجموعة» لمجموعة فيزياء الثالث الثانوي', en: 'The course’s access tab: a group rule for the Secondary 3 physics group' },
  },
  {
    key: 'help.learning.step4', role: 'owner', path: (k) => A(`/learning/quizzes/${L(k).quizzes.unit}`), views: DESK, wait: tid('lrn-quiz-item'),
    prepare: async (k) => { await scrollMain(k, tid('lrn-quiz-add-questions'), 520); },
    highlights: [{ target: tid('lrn-quiz-add-questions'), step: 5 }],
    alt: { ar: 'اختبار الوحدة الأولى: أسئلته من بنك الأسئلة، و«إضافة أسئلة من البنك»', en: 'The Unit 1 quiz: its questions from the question bank, and adding questions from the bank' },
  },
  {
    key: 'help.learning.step5', role: 'owner', path: A('/'), views: DESK, wait: tid('user-menu'),
    prepare: async (k) => { await issuePin(k, own(k, 'pin21')); await scrollMain(k, tid('lrn-student-tab'), 24); },
    highlights: [{ target: tid('lrn-student-slip'), step: 6 }, { target: tid('lrn-student-slip-print'), step: 7 }],
    alt: { ar: 'تبويب «التعلّم» في صفحة الطالب بعد إصدار الرقم السري: كود الطالب والرقم السري ورمز QR، وزر «طباعة»', en: 'The student page’s Learning tab after issuing a PIN: the student code, the PIN and a QR code, and Print' },
  },
  {
    key: 'help.learning.step6', role: 'owner', path: A('/'), views: DESK, wait: tid('user-menu'),
    prepare: async (k) => { await printSlips(k, own(k, 'pin21')); },
    highlights: [{ target: tid('lrn-print-slips-print'), step: 7 }],
    alt: { ar: 'صفحة «بيانات دخول الطلاب إلى التعلّم»: ورقة الطالب جاهزة للطباعة، وزر «طباعة»', en: 'The learning sign-in slips page: the student’s slip ready to print, and Print' },
  },

  /* ================= 23 protected-video «دروس الفيديو المحمي» (Phase 11: pictures) */
  {
    key: 'help.protected-video.step1', role: 'owner', path: (k) => A(`/learning/courses/${L(k).courses.physics}`), views: DESK, wait: tid('lrn-course'),
    prepare: async (k) => {
      const add = k.tid('lrn-course-add-lesson').nth(1);
      await add.scrollIntoViewIfNeeded();
      await add.click();
      await k.tid('lrn-course-lesson-kind-video').waitFor();
      await k.settle();
    },
    highlights: [{ target: tid('lrn-course-lesson-kind-video'), step: 1 }],
    alt: { ar: '«إضافة درس» في الوحدة الثانية: أنواع الدروس، ومنها «درس فيديو»', en: 'Add lesson in Unit 2: the lesson kinds, among them a video lesson' },
  },
  {
    key: 'help.protected-video.step2', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.lecture}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => { await k.tid('lrn-video-status').first().waitFor(); await scrollMain(k, tid('lrn-video-status'), 120); },
    highlights: [{ target: tid('lrn-video-status'), step: 4 }, { target: tid('lrn-lesson-max-views'), step: 5 }],
    alt: { ar: 'درس الفيديو بعد المعالجة: حالة الفيديو ومعاينته، و«عدد مرات المشاهدة»', en: 'The video lesson once processed: the video’s state and preview, and the number of views' },
  },
  {
    key: 'help.protected-video.step3', role: 'owner', path: A('/learning/settings'), views: DESK, wait: tid('lrn-video-settings'),
    prepare: async (k) => { await scrollMain(k, tid('lrn-video-settings'), 24); },
    highlights: [{ target: tid('lrn-video-devices'), step: 6 }, { target: tid('lrn-video-1080p'), step: 7 }],
    alt: { ar: '«الفيديو المحمي» في «إعدادات التعلّم»: عدد الأجهزة، والعلامة المائية وشفافيتها، و«جودة 1080p»', en: 'Protected video in the learning settings: devices per student, the watermark and its opacity, and 1080p quality' },
  },
  {
    key: 'help.protected-video.step4', role: 'owner', path: (k) => A(`/m/student/${X().deviceStudent}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-learning').click(); await k.tid('lrn-student-device').first().waitFor(); await scrollMain(k, tid('lrn-student-device'), 160); },
    highlights: (k) => [{ target: `xpath=//*[normalize-space()="${k.t('إعادة ضبط الأجهزة', 'Reset devices')}"]/ancestor-or-self::button[1]`, step: 9 }],
    alt: { ar: 'تبويب «التعلّم» في صفحة الطالب: «الأجهزة» المسجّلة، و«إلغاء الجهاز» و«إعادة ضبط الأجهزة»', en: 'The student page’s Learning tab: the registered devices, Remove device and Reset devices' },
  },
  {
    key: 'help.protected-video.step5', role: 'owner', path: A('/learning/security'), views: DESK, wait: tid('lrn-security-events'),
    prepare: async (k) => { await k.tid('lrn-security-event').first().waitFor(); await k.settle(); },
    highlights: [{ target: `${tid('lrn-security-event')} >> nth=0`, step: 10 }, { target: tid('lrn-security-code'), step: 11 }],
    alt: { ar: '«تنبيهات الحماية»: تنبيه محاولة التشغيل على جهاز زائد عن الحد، والبحث برمز الجلسة', en: 'Protection alerts: an attempt to play on a device over the limit, and the search by session code' },
  },

  /* ================= 24 quiz-questions-and-grading «الاختبارات الإلكترونية: أنواع الأسئلة والتصحيح» (Phase 11: pictures) */
  {
    key: 'help.quiz-questions-and-grading.step1', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank-row'),
    highlights: [{ target: tid('lrn-bank-new-question'), step: 1 }],
    alt: { ar: '«بنك الأسئلة»: أسئلة الفيزياء بأنواعها، و«سؤال جديد» و«استيراد من Word» و«استيراد من Excel»', en: 'The question bank: the physics questions and their types, with New question, Import from Word and Import from Excel' },
  },
  {
    key: 'help.quiz-questions-and-grading.step2', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank-row'),
    prepare: async (k) => { await bankQuestion(k, k.t('احسب فرق الجهد', 'احسب فرق الجهد')); await scrollMain(k, tid('lrn-q2-num-value'), 200); },
    highlights: [{ target: tid('lrn-q2-num-value'), step: 2 }],
    alt: { ar: 'سؤال «إجابة رقمية»: القيمة الصحيحة ونوع السماح', en: 'A numeric answer question: the correct value and the tolerance' },
  },
  {
    key: 'help.quiz-questions-and-grading.step3', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank-row'),
    prepare: async (k) => { await bankQuestion(k, 'رتّب خطوات'); await scrollMain(k, tid('lrn-q2-order-item'), 200); },
    highlights: [{ target: `${tid('lrn-q2-order-item')} >> nth=0`, step: 4 }],
    alt: { ar: 'سؤال «ترتيب»: العناصر بترتيبها الصحيح، وزرا «لأعلى» و«لأسفل»', en: 'An ordering question: the items in their right order, with Up and Down' },
  },
  {
    key: 'help.quiz-questions-and-grading.step4', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank-row'),
    prepare: async (k) => { await bankQuestion(k, 'اشرح لماذا'); await scrollMain(k, tid('lrn-q2-guide'), 200); },
    highlights: [{ target: tid('lrn-q2-guide'), step: 5 }],
    alt: { ar: '«سؤال مقالي»: نص السؤال و«دليل التصحيح»', en: 'An essay question: its text and the grading guide' },
  },
  {
    key: 'help.quiz-questions-and-grading.step5', role: 'owner', path: A('/learning/grading'), views: DESK, wait: tid('lrn-q2-grading-row'),
    highlights: [{ target: `${tid('lrn-q2-grading-row')} >> nth=0`, step: 6 }],
    alt: { ar: '«التصحيح»: محاولات اختبار الوحدة الثانية التي تنتظر تصحيح السؤال المقالي، الأقدم أولًا', en: 'Grading: the Unit 2 quiz attempts waiting for their essay to be graded, oldest first' },
  },
  {
    key: 'help.quiz-questions-and-grading.step6', role: 'owner', path: A('/learning/grading'), views: DESK, wait: tid('lrn-q2-grading-row'),
    prepare: async (k) => {
      await k.tid('lrn-q2-grading-row').first().click();
      await k.tid('lrn-q2-grade-score').first().waitFor({ timeout: 20_000 });
      await scrollMain(k, tid('lrn-q2-grade-score'), 320);
      await k.tid('lrn-q2-grade-score').first().locator('input').first().fill('3').catch(async () => k.tid('lrn-q2-grade-score').first().fill('3'));
      await k.settle();
    },
    highlights: [{ target: `${tid('lrn-q2-grade-save')} >> nth=0`, step: 6 }],
    alt: { ar: 'تصحيح سؤال مقالي: إجابة الطالب، ودليل التصحيح، والدرجة، و«حفظ الدرجة»', en: 'Grading an essay: the student’s answer, the grading guide, the score and Save score' },
  },
  {
    key: 'help.quiz-questions-and-grading.step7', role: 'owner', path: (k) => A(`/learning/quizzes/${X().essayQuiz}/attempts`), views: DESK, wait: tid('lrn-quiz-attempts'),
    prepare: async (k) => { await open(k, tid('lrn-q2-regrade'), tid('lrn-q2-regrade-dialog')); },
    highlights: [{ target: tid('lrn-q2-regrade-run'), step: 7 }],
    alt: { ar: 'نافذة «إعادة التصحيح»: اختيار السؤال، ثم «معاينة التغييرات»', en: 'The Regrade window: choosing the question, then Preview the changes' },
  },
  {
    key: 'help.quiz-questions-and-grading.step8', role: 'owner', path: (k) => A(`/learning/quizzes/${X().essayQuiz}/analysis`), views: DESK, wait: tid('lrn-q2-analysis'),
    prepare: async (k) => { await k.tid('lrn-q2-analysis-item').first().waitFor({ timeout: 20_000 }).catch(() => undefined); await k.settle(); },
    highlights: [{ target: `${tid('lrn-q2-analysis-item')} >> nth=0`, step: 8 }],
    alt: { ar: '«تحليل الأسئلة»: نسبة الإجابة الصحيحة ومعامل التمييز والارتباط بالدرجة لكل سؤال', en: 'Item analysis: each question’s percent correct, discrimination and correlation with the score' },
  },
  {
    key: 'help.quiz-questions-and-grading.step9', role: 'owner', path: (k) => A(`/learning/quizzes/${L(k).quizzes.quick}/attempts`), views: DESK, wait: tid('lrn-quiz-attempts'),
    highlights: [{ target: `${tid('lrn-q2-flags')} >> nth=0`, step: 9 }],
    alt: { ar: '«المحاولات والتصحيح»: محاولات الاختبار القصير بدرجاتها وعدد مؤشرات كل محاولة', en: 'Attempts and grading: the short quiz’s attempts with their scores and each one’s flags' },
  },
  {
    key: 'help.quiz-questions-and-grading.step10', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank-row'),
    prepare: async (k) => { await open(k, tid('lrn-q2-word-import'), tid('lrn-q2-word-dialog')); },
    highlights: [{ target: `${tid('lrn-q2-word-dialog')} ecms-file-drop`, step: 10 }],
    alt: { ar: 'نافذة «استيراد من Word»: اختيار ملف Word والقواعد التي يُقرأ بها', en: 'The Import from Word window: choosing the Word file, and the rules it is read by' },
  },

  /* ================= 25 lesson-content-tools «أدوات كتابة الدروس» (Phase 11: pictures) */
  {
    key: 'help.lesson-content-tools.step1', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.series}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => {
      await k.page.locator('.lrn-editor .lrn-callout p').first().click();
      await scrollMain(k, '.lrn-editor .lrn-callout', 260);
    },
    highlights: [{ target: tid('lrn-editor-tool-callout'), step: 1 }, { target: '.lrn-editor .lrn-callout >> nth=0' }],
    alt: { ar: 'محرر الدرس: إطار «ملاحظة» في النص، وزر «إطار ملاحظة» وأدواته', en: 'The lesson editor: a Note box in the text, and the Callout box button and its tools' },
  },
  {
    key: 'help.lesson-content-tools.step2', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.series}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => {
      await editorTool(k, 'diagram', tid('lrn-editor-diagram'));
      const canvas = k.tid('lrn-editor-diagram-canvas');
      const box = (await canvas.boundingBox())!;
      const at = (x: number, y: number) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
      const drag = async (tool: string, a: [number, number], b: [number, number]) => {
        await k.tid(`lrn-editor-diagram-tool-${tool}`).click();
        const p = at(...a);
        const q = at(...b);
        await k.page.mouse.move(p.x, p.y);
        await k.page.mouse.down();
        await k.page.mouse.move(q.x, q.y, { steps: 8 });
        await k.page.mouse.up();
      };
      await drag('rect', [0.18, 0.3], [0.48, 0.62]);
      await drag('ellipse', [0.58, 0.3], [0.82, 0.62]);
      await drag('arrow', [0.49, 0.46], [0.57, 0.46]);
      await k.settle();
    },
    highlights: [{ target: `${tid('lrn-editor-diagram-tool-select')} >> xpath=..`, step: 2 }],
    alt: { ar: 'نافذة «رسم توضيحي»: الأدوات، ومستطيل وشكل بيضاوي وسهم على اللوحة', en: 'The Diagram window: the tools, and a rectangle, an ellipse and an arrow on the canvas' },
  },
  {
    key: 'help.lesson-content-tools.step3', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.series}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => {
      await editorTool(k, 'molecule', tid('lrn-editor-molecule'));
      await k.tid('lrn-editor-molecule-smiles').locator('input').first().fill('CCO').catch(async () => k.tid('lrn-editor-molecule-smiles').fill('CCO'));
      await k.tid('lrn-editor-molecule-render').click();
      await k.tid('lrn-editor-molecule-preview').locator('img, svg').first().waitFor({ timeout: 30_000 });
      await k.settle();
    },
    highlights: [{ target: tid('lrn-editor-molecule-render'), step: 3 }],
    alt: { ar: 'نافذة «صيغة بنائية»: CCO بنظام SMILES، ومعاينة صيغة الإيثانول', en: 'The Structural formula window: CCO in SMILES, and the preview of ethanol' },
  },
  {
    key: 'help.lesson-content-tools.step4', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.series}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => {
      await editorTool(k, 'chem', tid('lrn-editor-math'));
      await k.tid('lrn-editor-math-chem').locator('input').first().fill('2H2 + O2 -> 2H2O').catch(async () => k.tid('lrn-editor-math-chem').fill('2H2 + O2 -> 2H2O'));
      await k.settle();
    },
    highlights: [{ target: tid('lrn-editor-math-save'), step: 4 }],
    alt: { ar: 'نافذة «معادلة كيميائية»: 2H2 + O2 -> 2H2O ومعاينتها، و«إدراج»', en: 'The Chemical equation window: 2H2 + O2 -> 2H2O with its preview, and Insert' },
  },

  /* ================= the share image of the help category «التعلّم» */
  og('og.help.learning', { role: 'learner', path: (k) => `/portal/learn/s/${L(k).learners['learn.ar-desk']!.studentId}/c/${L(k).courses.physics}`, wait: tid('learn-course'),
    alt: { ar: 'التعلّم: مقرر الفيزياء في بوابة الطالب، بنسبة الإتمام ووحداته ودروسه', en: 'Learning: the physics course in the student’s portal, with how much is done and its units and lessons' } }),
];
