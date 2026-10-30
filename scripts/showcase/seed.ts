/**
 * The showcase seed (docs/SHOWCASE.md, docs/PHASE7-PLAN.md §D): «مركز النور التعليمي» (`alnour`) with eight weeks of
 * realistic, entirely FICTITIOUS life, built through the real HTTP API of the isolated stack (scripts/showcase/stack.sh)
 * exactly as the console, the staff app and the outside parties (the fake Meta, the fake Odoo, the fake LMS) would —
 * every hook, code, charge and notification runs. Deterministic: mulberry32 with seed 7, fixed name lists
 * (data/names.ts), phones 0100000xxxx, and every date built backward from the anchor day.
 *
 *   npx tsx scripts/showcase/seed.ts [--anchor YYYY-MM-DD]      (default: today in Cairo)
 *
 * Needs a FRESH stack (scripts/showcase/stack.sh up --fresh): the center must not exist yet. Writes the facts the
 * capture specs need to .tmp/showcase/seed.json (e2e/showcase/lib/world.ts SeedFacts).
 *
 * The anchor should be the day of the capture: the server decides «today», what is overdue and the session phases
 * from its own clock (docs/SHOWCASE.md «Determinism»).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { request as pwRequest } from '@playwright/test';
import {
  API, CHAT_PATHS, PORTAL_PROCESSOR_NOTICE, SAAS_BASIC_PLAN, SAAS_LEARNING_PLAN, SAAS_STORAGE_ADDON, WA_PATHS, WHATSAPP_PROCESSOR_NOTICE, addDays, and, cairoToday, eanCheckDigit,
  newCenterSection, weekdayOf,
  type CenterSection, type CheckoutLine, type CheckoutResponse, type GoodsReceiptResponse, type InvCountDto, type InvOrderDto, type CenterSitePageListItem, type CreateExamsResponse, type CreateTenantResponse, type L, type ProvisionStatus,
  type ResultsLinkResponse, type ScheduleSlot,
} from '@ecms/shared';
import { Api, setPlatformSetting } from '../../e2e/helpers/door.js';
import { putSettings, savePublishPage, publishSite } from '../../e2e/helpers/center-site.js';
import { pdf, WA_QA_MEDIA } from '../../e2e/helpers/wa-qa-media.js';
import { CENTER, CENTER_URL, CONSOLE_URL, FAKES, OUT, PLATFORM_OWNER, ROOT, SLUG, STAFF_PASSWORD, TWINS, mulberry32, twinUrl, type SeedFacts } from '../../e2e/showcase/lib/world.js';
import { AREAS, FAMILY, FATHER_FIRST, FEMALE_FIRST, MALE_FIRST, SCHOOLS, STAFF, TOPICS } from './data/names.js';
import { avatarWebp, closeArt, homeworkPng, logoPng } from './lib/art.js';
import { lockForReactivation, midPeriod, payOrder, pendingReference, platformPlans, seedLearning } from './learning.js';
import { seedHelpExtras } from './help-extras.js';
import { holdAccounting, seedAccounting } from './accounting.js';

/* ------------------------------------------------------------------ arguments, randomness, dates */

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ANCHOR = arg('anchor') ?? cairoToday();
if (!/^\d{4}-\d{2}-\d{2}$/.test(ANCHOR)) throw new Error('--anchor YYYY-MM-DD');
if (ANCHOR > cairoToday()) throw new Error(`--anchor ${ANCHOR} is in the future (the server's today is ${cairoToday()})`);
if (ANCHOR !== cairoToday()) console.warn(`! anchor ${ANCHOR} is not today (${cairoToday()}): the server still decides «today» and what is overdue by its clock`);

const rnd = mulberry32(7);
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const chance = (p: number): boolean => rnd() < p;
const between = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const l = (ar: string, en: string): L => ({ ar, en });
const monthOf = (d: string) => `${d.slice(0, 7)}-01`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stepNo = 0;
/** when each step began (real time): lib/present.ts gives each step its own minutes of the anchor's morning */
const stepTimes: string[] = [];
const step = (what: string) => {
  stepTimes.push(new Date().toISOString());
  console.log(`\n[${++stepNo}] ${what}`);
};

/** the day the data starts: eight weeks before the anchor */
const START = addDays(ANCHOR, -56);
const W = weekdayOf(ANCHOR);
/** a weekday `k` days after the anchor's (the schedules are laid out around the anchor's weekday) */
const day = (k: number) => (W + k) % 7;

/* ------------------------------------------------------------------ the plan of the center */

interface GroupDef {
  key: string; name: string; subject: string; teacher: string; grade: string; room: number;
  slots: [number, string, string][]; plan: 'monthly' | 'monthly12' | 'session'; color: string; capacity: number;
}
/**
 * Eight groups. Today (the anchor) holds: math 12-A at 08:30 (done), physics 12 at 10:00 (running at the scene's
 * 10:30, half checked in), English 9 at 12:00 and Arabic 10 at 16:00 (later). Math 12-A and 12-B are the same
 * teacher, subject and grade: a student absent from one lesson who attends the same lesson in the other counts as
 * «حضر في مجموعة أخرى».
 */
const GROUPS: GroupDef[] = [
  { key: 'math12a', name: 'رياضيات الثالث الثانوي (أ)', subject: 'math', teacher: 'math', grade: 'sec3', room: 0, plan: 'monthly12', color: '#C62828', capacity: 24,
    slots: [[0, '08:30', '10:00'], [3, '16:00', '17:30']] },
  { key: 'math12b', name: 'رياضيات الثالث الثانوي (ب)', subject: 'math', teacher: 'math', grade: 'sec3', room: 0, plan: 'monthly12', color: '#AD1457', capacity: 24,
    slots: [[1, '16:00', '17:30'], [4, '16:00', '17:30']] },
  { key: 'phys12', name: 'فيزياء الثالث الثانوي', subject: 'physics', teacher: 'physics', grade: 'sec3', room: 1, plan: 'monthly12', color: '#1565C0', capacity: 24,
    slots: [[0, '10:00', '11:30'], [3, '18:00', '19:30']] },
  { key: 'phys11', name: 'فيزياء الثاني الثانوي', subject: 'physics', teacher: 'physics', grade: 'sec2', room: 1, plan: 'monthly', color: '#00838F', capacity: 20,
    slots: [[1, '18:00', '19:30'], [5, '12:00', '13:30']] },
  { key: 'eng9', name: 'اللغة الإنجليزية الثالث الإعدادي', subject: 'english', teacher: 'english', grade: 'prep3', room: 2, plan: 'monthly', color: '#2E7D32', capacity: 20,
    slots: [[0, '12:00', '13:30'], [2, '15:00', '16:30']] },
  { key: 'eng11', name: 'اللغة الإنجليزية الثاني الثانوي', subject: 'english', teacher: 'english', grade: 'sec2', room: 2, plan: 'monthly', color: '#558B2F', capacity: 20,
    slots: [[1, '14:00', '15:30'], [4, '14:00', '15:30']] },
  { key: 'arab10', name: 'اللغة العربية الأول الثانوي', subject: 'arabic', teacher: 'arabic', grade: 'sec1', room: 3, plan: 'session', color: '#6A1B9A', capacity: 20,
    slots: [[0, '16:00', '17:30'], [2, '17:00', '18:30']] },
  { key: 'math11', name: 'رياضيات الثاني الثانوي', subject: 'math', teacher: 'math', grade: 'sec2', room: 0, plan: 'monthly', color: '#EF6C00', capacity: 24,
    slots: [[2, '18:00', '19:30'], [5, '10:00', '11:30']] },
];

const SUBJECTS = [
  { key: 'math', nameAr: 'الرياضيات', nameEn: 'Mathematics', code: 'MATH', color: '#C62828' },
  { key: 'physics', nameAr: 'الفيزياء', nameEn: 'Physics', code: 'PHYS', color: '#1565C0' },
  { key: 'english', nameAr: 'اللغة الإنجليزية', nameEn: 'English', code: 'ENG', color: '#2E7D32' },
  { key: 'arabic', nameAr: 'اللغة العربية', nameEn: 'Arabic', code: 'ARB', color: '#6A1B9A' },
];
const ROOMS = [{ name: 'القاعة 1', capacity: 30 }, { name: 'القاعة 2', capacity: 30 }, { name: 'القاعة 3', capacity: 24 }, { name: 'القاعة 4', capacity: 24 }];
const GRADE_NAMES: Record<string, string> = { sec3: 'الصف الثالث الثانوي', sec2: 'الصف الثاني الثانوي', sec1: 'الصف الأول الثانوي', prep3: 'الصف الثالث الإعدادي' };

interface Kid {
  i: number; nameAr: string; gender: 'male' | 'female'; grade: string; phone: string | null; guardianName: string; guardianPhone: string;
  relation: 'father' | 'mother'; family: string; skill: number; absentRate: number; school: string; area: string; groups: string[];
  plan?: 'installments' | 'full'; sibling?: boolean; joinLate?: boolean; payPattern: 'all' | 'oct_due' | 'sep_oct_due' | 'partial';
  id?: number;
}

/** 60 students: 22 in the third secondary, 16 in the second, 12 in the third preparatory, 10 in the first secondary. */
function buildKids(): Kid[] {
  const kids: Kid[] = [];
  const used = new Set<string>();
  let guardianSeq = 0;
  const grades: [string, number][] = [['sec3', 22], ['sec2', 16], ['prep3', 12], ['sec1', 10]];
  for (const [grade, n] of grades) {
    for (let k = 0; k < n; k++) {
      const gender = chance(0.5) ? 'male' : 'female';
      let nameAr = '';
      let father = '';
      let family = '';
      for (let t = 0; t < 50; t++) {
        father = pick(FATHER_FIRST);
        family = pick(FAMILY);
        nameAr = `${pick(gender === 'male' ? MALE_FIRST : FEMALE_FIRST)} ${father} ${family}`;
        if (!used.has(nameAr) && !nameAr.startsWith(`${father} `)) break;
      }
      used.add(nameAr);
      const i = kids.length + 1;
      const relation = chance(0.75) ? 'father' : 'mother';
      const guardianName = relation === 'father' ? `${father} ${pick(FATHER_FIRST)} ${family}` : `${pick(FEMALE_FIRST)} ${pick(FATHER_FIRST)} ${pick(FAMILY)}`;
      const r = rnd();
      kids.push({
        i, nameAr, gender, grade, phone: grade === 'prep3' ? null : `0100000${String(1000 + i).slice(-4)}`.replace(/^0100000(\d{4})$/, '0100001$1').slice(0, 11),
        guardianName, guardianPhone: `01000002${String(++guardianSeq).padStart(3, '0')}`, relation, family,
        skill: 0.55 + rnd() * 0.42, absentRate: pick([0.03, 0.05, 0.06, 0.08, 0.12, 0.2]), school: pick(SCHOOLS), area: pick(AREAS), groups: [],
        payPattern: r < 0.68 ? 'all' : r < 0.86 ? 'oct_due' : r < 0.95 ? 'sep_oct_due' : 'partial',
      });
    }
  }
  // the phones: students 01000001NNN, guardians 01000002NNN (siblings share their guardian's)
  for (const k of kids) if (k.phone) k.phone = `01000001${String(k.i).padStart(3, '0')}`;
  // six sibling pairs: the younger one takes the elder one's guardian (and family name)
  const pairs: [number, number][] = [[1, 45], [4, 30], [9, 52], [14, 37], [24, 57], [33, 49]];
  for (const [a, b] of pairs) {
    const elder = kids[a - 1]!;
    const younger = kids[b - 1]!;
    const first = younger.nameAr.split(' ')[0]!;
    const father = elder.nameAr.split(' ')[1]!;
    younger.nameAr = `${first} ${father} ${elder.family}`;
    younger.family = elder.family;
    Object.assign(younger, { guardianName: elder.guardianName, guardianPhone: elder.guardianPhone, relation: elder.relation, sibling: true });
    elder.sibling = true;
  }
  // groups by grade
  const of = (g: string) => kids.filter((k) => k.grade === g);
  of('sec3').forEach((k, n) => {
    k.groups.push(n % 2 === 0 ? 'math12a' : 'math12b');
    if (n < 17) k.groups.push('phys12');
  });
  of('sec2').forEach((k, n) => {
    if (n < 14) k.groups.push('math11');
    if (n >= 2) k.groups.push('phys11');
    if (n % 3 !== 0) k.groups.push('eng11');
  });
  of('prep3').forEach((k, n) => { k.groups.push('eng9'); if (n >= 9) k.joinLate = true; });
  of('sec1').forEach((k) => k.groups.push('arab10'));
  // the star of the results page: the best third-secondary physics student, who rarely misses a session
  const star = of('sec3').filter((k) => k.groups.includes('phys12')).sort((a, b) => b.skill - a.skill)[0]!;
  Object.assign(star, { absentRate: 0.01, skill: Math.max(star.skill, 0.93), payPattern: 'all' });
  // payment plans other than the group's: three on 3 installments, two the whole course
  for (const n of [2, 6, 11]) of('sec3')[n]!.plan = 'installments';
  for (const n of [3, 8]) of('sec3')[n]!.plan = 'full';
  return kids;
}

/* ------------------------------------------------------------------ main */

const facts: Partial<SeedFacts> & Pick<SeedFacts, 'students' | 'groups' | 'today' | 'lastSession' | 'resultsTokens' | 'receiptTokens' | 'conversations' | 'guardians' | 'paymentIds' | 'studentNames' | 'sessions'> = {
  anchor: ANCHOR, students: {}, sessions: {}, groups: {}, today: {}, lastSession: {}, resultsTokens: {}, receiptTokens: {}, conversations: {}, guardians: {}, paymentIds: {},
  studentNames: {},
};

async function main(): Promise<void> {
  const seedStart = new Date().toISOString();
  const commit = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim();
  facts.commit = commit;
  console.log(`showcase seed: ${CENTER.nameAr} (${SLUG}) at ${CENTER_URL}, anchor ${ANCHOR} (${START} → ${ANCHOR}), commit ${commit}`);

  /* ---------------- the console: the center, its subscription price, the platform switches */
  step('the platform: the two plans and cart payments, the center (provisioned through the console API), the portal / WhatsApp / billing lists, «التعلّم» by plan');
  const platform = await Api.login(CONSOLE_URL, PLATFORM_OWNER.email, PLATFORM_OWNER.password);
  const existing = await platform.search('tenant', { domain: ['slug', '=', SLUG], fields: ['id'], limit: 1 });
  if (existing.total) throw new Error(`the center ${SLUG} already exists: start from a fresh stack (scripts/showcase/stack.sh up --fresh)`);
  // Phase 10: the two plans on sale (the Basic plan's prices beside 0018's), cart payments, «التعلّم» by plan
  await platformPlans(platform);
  const made = await platform.post<CreateTenantResponse>(API.platform.tenants, {
    slug: SLUG, nameAr: CENTER.nameAr, nameEn: CENTER.nameEn, ownerName: STAFF.owner.name, ownerPhone: STAFF.owner.phone, ownerPassword: STAFF_PASSWORD,
    subscription: { planCode: SAAS_LEARNING_PLAN },
  });
  for (let t = 0; ; t++) {
    const st = await platform.get<ProvisionStatus>(API.platform.tenantStatus(made.tenantId));
    if (st.status === 'active') break;
    if (st.status === 'failed' || t > 180) throw new Error(`provisioning ${SLUG}: ${JSON.stringify(st)}`);
    await sleep(500);
  }
  facts.tenantId = made.tenantId;
  // «الحسابات» (2026-10-29): «before accounting» like a center with a history, until the accounting step's backfill and go-live
  holdAccounting(made.tenantId);
  const list = (v: { allCenters: boolean; tenantIds: number[] }) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, made.tenantId])] });
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(platform, 'portal', list);
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(platform, 'whatsapp', list);
  await setPlatformSetting<{ enabled: boolean; testTenantIds: number[] }>(platform, 'billing', (v) => ({ ...v, enabled: true, testTenantIds: [...new Set([...v.testTenantIds, made.tenantId])] }));
  await platform.post(API.platform.integrations.odooPing, {});

  const api = await Api.login(CENTER_URL, STAFF.owner.phone, STAFF_PASSWORD);
  const ownerUserId = api.auth.user.id;
  const create = async (model: string, values: Record<string, unknown>) => (await api.post<{ id: number }>(API.m(model), values)).id;

  /* ---------------- identity */
  step('the center: identity, logo, receipts, marks, the self check-in window');
  await api.json('PATCH', API.settings.center, {
    nameEn: CENTER.nameEn, phone: CENTER.phone, whatsapp: CENTER.whatsapp, address: CENTER.address.ar, governorate: 'giza', brand: '#0F5363',
    receiptFooter: 'شكرًا لثقتكم. يُرجى الاحتفاظ بالإيصال.', receiptPaper: '80mm', lateAfterMin: 10, graceDays: 5,
    paymentMethods: ['cash', 'vodafone_cash', 'instapay', 'card'], selfCheckinBeforeMin: 45, studentCodePrefix: 'N', receiptPrefix: 'R',
    academicYearStart: `${ANCHOR.slice(0, 4)}-09-01`, academicYearEnd: `${Number(ANCHOR.slice(0, 4)) + 1}-06-30`,
  });
  const logo = await logoPng();
  const up = await api.ctx.fetch(API.settings.centerLogo, {
    method: 'PUT', headers: { Authorization: `Bearer ${(api as unknown as { token: string }).token}`, 'X-ECMS': '1' },
    multipart: { file: { name: 'alnour-logo.png', mimeType: 'image/png', buffer: logo } },
  });
  if (!up.ok()) throw new Error(`logo: ${up.status()} ${await up.text()}`);

  /* ---------------- master data */
  step('master data: rooms, subjects, teachers, plans');
  const roomIds: number[] = [];
  for (const r of ROOMS) roomIds.push(await create('room', r));
  const subjects: Record<string, number> = {};
  for (const s of SUBJECTS) subjects[s.key] = await create('subject', { nameAr: s.nameAr, nameEn: s.nameEn, code: s.code, color: s.color });
  const teachers: Record<string, number> = {};
  for (const t of STAFF.teachers) {
    teachers[t.key] = await create('teacher', { nameAr: t.nameAr, nameEn: t.nameEn, title: t.title, phone: t.phone, whatsapp: t.phone, shareType: 'percent', shareValue: 40 });
  }
  facts.subjects = subjects;
  facts.teachers = teachers;
  const grades = Object.fromEntries((await api.search<{ nameAr: string }>('grade', { fields: ['nameAr'], limit: 40 })).records.map((g) => [g.nameAr, g.id]));
  const gradeId = (key: string) => grades[GRADE_NAMES[key]!]!;
  facts.grades = Object.fromEntries(Object.keys(GRADE_NAMES).map((key) => [key, gradeId(key)]));
  const plans = (await api.search<{ type: string; nameAr: string }>('payment-plan', { fields: ['type', 'nameAr'], limit: 20 })).records;
  const planOf = (type: string) => plans.find((p) => p.type === type)!.id;
  await api.patch(API.record('payment-plan', planOf('monthly')), { amount: 350 });
  await api.patch(API.record('payment-plan', planOf('per_session')), { amount: 60 });
  const monthly12 = await create('payment-plan', { nameAr: 'اشتراك شهري — الثالث الثانوي', nameEn: 'Monthly — Secondary 3', type: 'monthly', amount: 450, dueDay: 1 });
  const planIds = { monthly: planOf('monthly'), monthly12, session: planOf('per_session'), installments: planOf('installments'), full: planOf('full_course') };

  /* ---------------- staff accounts */
  step('staff accounts: the secretary, the reception desk, the teachers, the self check-in device');
  const roles = Object.fromEntries((await api.search<{ key: string }>('role', { fields: ['key'], limit: 50 })).records.map((r) => [r.key, r.id]));
  const user = (body: Record<string, unknown>) => api.post<{ id: number; login: string }>('/api/users', { password: STAFF_PASSWORD, ...body });
  const secretary = await user({ name: STAFF.secretary.name, phone: STAFF.secretary.phone, roleIds: [roles['secretary']] });
  const reception = await user({ name: STAFF.reception.name, login: STAFF.reception.login, phone: STAFF.reception.phone, roleIds: [roles['secretary']] });
  const teacherUsers: Record<string, { id: number; login: string }> = {};
  for (const t of STAFF.teachers) {
    teacherUsers[t.key] = await user({ name: t.nameAr, phone: t.phone, roleIds: [roles['teacher']], teacherId: teachers[t.key] });
  }
  const kiosk = await user({ name: STAFF.kiosk.name, login: STAFF.kiosk.login, roleIds: [roles['kiosk']] });
  facts.users = {
    owner: { id: ownerUserId, login: STAFF.owner.phone, password: STAFF_PASSWORD },
    secretary: { id: secretary.id, login: secretary.login, password: STAFF_PASSWORD },
    reception: { id: reception.id, login: reception.login, password: STAFF_PASSWORD },
    kiosk: { id: kiosk.id, login: kiosk.login, password: STAFF_PASSWORD },
    teacher: { id: teacherUsers['math']!.id, login: teacherUsers['math']!.login, password: STAFF_PASSWORD },
  };

  /* ---------------- groups */
  step(`groups: ${GROUPS.length}, starting ${START}, schedules around the anchor's weekday`);
  const groupIds: Record<string, number> = {};
  for (const g of GROUPS) {
    const schedule: ScheduleSlot[] = g.slots.map(([k, start, end]) => ({ day: day(k), start, end }));
    groupIds[g.key] = await create('group', {
      name: g.name, subjectId: subjects[g.subject], teacherId: teachers[g.teacher], gradeId: gradeId(g.grade), roomId: roomIds[g.room], capacity: g.capacity,
      startDate: START, defaultPlanId: planIds[g.plan], state: 'active', color: g.color, schedule, audience: 'mixed',
    });
  }
  facts.groups = groupIds;

  /* ---------------- students and enrollments */
  const kids = buildKids();
  step(`students: ${kids.length} with their guardians; enrollments`);
  for (const k of kids) {
    k.id = await create('student', {
      nameAr: k.nameAr, gender: k.gender, gradeId: gradeId(k.grade), phone: k.phone, whatsapp: k.phone, guardianName: k.guardianName, guardianPhone: k.guardianPhone,
      guardianRelation: k.relation, schoolName: k.school, schoolType: chance(0.7) ? 'public' : 'experimental', governorate: 'giza', area: k.area,
      joinDate: k.joinLate ? addDays(ANCHOR, -21) : START, source: pick(['friend', 'friend', 'facebook', 'school', 'flyer']),
      ...(k.grade.startsWith('sec') ? { track: k.grade === 'sec1' ? 'none' : pick(['science_sci', 'science_math', 'literary']) } : {}),
    });
    facts.studentNames[String(k.id)] = k.nameAr;
  }
  for (const g of GROUPS) {
    const members = kids.filter((k) => k.groups.includes(g.key));
    const plain = members.filter((k) => !k.joinLate && !k.sibling && !(g.plan === 'monthly12' && k.plan && g.key !== 'phys12'));
    if (plain.length) await api.post(API.groups.enroll(groupIds[g.key]!), { studentIds: plain.map((k) => k.id), startDate: START });
    for (const k of members.filter((x) => !plain.includes(x))) {
      const special = g.key !== 'phys12' && k.plan;
      await api.post(API.groups.enroll(groupIds[g.key]!), {
        studentIds: [k.id], startDate: k.joinLate ? addDays(ANCHOR, -21) : START,
        ...(special ? { planId: planIds[k.plan!] } : {}),
        ...(k.sibling ? { discountType: 'percent', discountValue: 10, discountReason: 'siblings' } : {}),
      });
    }
  }

  /* ---------------- sessions: the past ones (the console's «حصة جديدة»), then generation from today */
  step('sessions: eight weeks of past sessions with their lesson numbers and titles; generation from today');
  interface Sess { id: number; group: GroupDef; date: string; start: string; lessonNo: number }
  const sessions: Sess[] = [];
  for (const g of GROUPS) {
    let n = 0;
    for (let d = START; d < ANCHOR; d = addDays(d, 1)) {
      for (const [k, start, end] of g.slots) {
        if (weekdayOf(d) !== day(k)) continue;
        const id = await create('session', { groupId: groupIds[g.key], date: d, startTime: start, endTime: end });
        sessions.push({ id, group: g, date: d, start, lessonNo: ++n });
      }
    }
    await api.post(API.groups.generateSessions(groupIds[g.key]!), {});
    const todays = await api.search<{ startTime: string }>('session', { domain: and(['groupId', '=', groupIds[g.key]!], ['date', '=', ANCHOR]), fields: ['startTime'], limit: 5 });
    for (const s of todays.records) {
      facts.today[g.key] = s.id;
      sessions.push({ id: s.id, group: g, date: ANCHOR, start: String(s.startTime).slice(0, 5), lessonNo: ++n });
    }
  }
  sessions.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || a.id - b.id);
  // one past session of English 11 was cancelled (the teacher was ill)
  const cancelled = sessions.find((s) => s.group.key === 'eng11' && s.date >= addDays(ANCHOR, -20));
  for (const s of sessions) {
    if (s.date === ANCHOR && s.group.key !== 'math12a' && s.group.key !== 'phys12') continue;
    const topic = TOPICS[s.group.subject]![(s.lessonNo - 1) % 18]!;
    await api.patch(API.attendance.lesson(s.id), { lessonNo: s.lessonNo, topic });
  }

  /* ---------------- attendance and session marks */
  step('attendance: every past session (late, excused, «حضر في مجموعة أخرى»), recitation and homework marks');
  const kidById = new Map(kids.map((k) => [k.id!, k]));
  const memberOn = (k: Kid, g: GroupDef, d: string) => k.groups.includes(g.key) && (!k.joinLate || d >= addDays(ANCHOR, -21));
  const score = (k: Kid, max: number) => Math.max(0, Math.min(max, Math.round((k.skill + (rnd() - 0.5) * 0.3) * max)));
  /** absences in math 12-A made up in 12-B (the same lesson): student id → lesson numbers */
  const madeUp = new Map<number, Set<number>>();
  /** lesson number → its math 12-A session (where the made-up absence shows «حضر في مجموعة أخرى») */
  const lessonOfA = new Map<number, number>();
  const excusedNotes = ['مريض', 'ظرف عائلي', 'اعتذار مسبق من ولي الأمر', 'موعد طبي'];
  const lateNotes = ['حضر بعد بدء الحصة بربع ساعة', ''];
  let marked = 0;
  for (const s of sessions) {
    if (cancelled && s.id === cancelled.id) continue;
    const running = s.date === ANCHOR && s.group.key === 'phys12';
    if (s.date === ANCHOR && !running && s.group.key !== 'math12a') continue;
    const members = kids.filter((k) => memberOn(k, s.group, s.date));
    if (running) {
      // the scene's 10:30: eleven of the group checked in at the reception or the door, the rest not marked yet
      for (const k of members.slice(0, 11)) {
        await api.post(API.attendance.checkIn(s.id), { studentId: k.id });
        await api.raw('POST', API.attendance.checkIn(s.id), { studentId: k.id, switchTo: k.i % 5 === 0 ? 'late' : 'present' });
      }
      continue;
    }
    const marks: Record<string, unknown>[] = [];
    const guests: number[] = [];
    for (const k of members) {
      const r = rnd();
      let status: 'present' | 'late' | 'excused' | 'absent' = 'present';
      if (r < k.absentRate) status = 'absent';
      else if (r < k.absentRate + 0.03) status = 'excused';
      else if (r < k.absentRate + 0.09) status = 'late';
      // a few math 12-A absences on purpose, made up in 12-B the next day
      if (s.group.key === 'math12a' && [3, 7, 11, 14].includes(s.lessonNo) && members.indexOf(k) === s.lessonNo % 5) status = 'absent';
      if (s.date === ANCHOR && [2, 7].includes(members.indexOf(k))) status = 'absent';
      const m: Record<string, unknown> = { studentId: k.id, status };
      if (status === 'excused') m['note'] = pick(excusedNotes);
      if (status === 'late') { const n = pick(lateNotes); if (n) m['note'] = n; }
      if (status === 'present' || status === 'late') {
        m['recitation'] = score(k, 10);
        if (chance(0.92)) m['homework'] = score(k, 10);
      }
      if (s.group.key === 'math12a') lessonOfA.set(s.lessonNo, s.id);
      if (status === 'absent' && s.group.key === 'math12a' && [3, 7, 11, 14].includes(s.lessonNo)) {
        if (!madeUp.has(k.id!)) madeUp.set(k.id!, new Set());
        madeUp.get(k.id!)!.add(s.lessonNo);
      }
      marks.push(m);
    }
    if (s.group.key === 'math12b') {
      for (const [sid, lessons] of madeUp) {
        if (!lessons.has(s.lessonNo)) continue;
        const k = kidById.get(sid)!;
        marks.push({ studentId: sid, status: 'present', recitation: score(k, 10), homework: score(k, 10), note: 'تعويض حصة المجموعة (أ)' });
        guests.push(sid);
        lessons.delete(s.lessonNo);
        if (!facts.students['coveredStudent'] || s.lessonNo === 14) {
          facts.students['coveredStudent'] = sid;
          facts.sessions['covered'] = lessonOfA.get(s.lessonNo)!;
          facts.sessions['guest'] = s.id;
        }
      }
    }
    if (!marks.length) continue;
    await api.put(API.attendance.save(s.id), { marks, guestsConfirmed: guests });
    marked++;
    facts.lastSession[s.group.key] = s.id;
  }
  if (cancelled) {
    await api.patch(API.record('session', cancelled.id), { state: 'cancelled', notes: 'اعتذار المدرس' });
    facts.sessions['cancelled'] = cancelled.id;
  }
  console.log(`  ${marked} sheets saved; ${sessions.length} sessions`);

  /* ---------------- money */
  step('payments: monthly dues paid month by month (some months overdue), installments, today\'s desk, one refund');
  /** a student's open charges (the engine pages its lists: one student at a time stays under its cap) */
  const openCharges = async (studentId: number) => (await api.search<{ dueDate: string; residual: number }>('installment', {
    domain: and(['studentId', '=', studentId], ['residual', '>', 0]), fields: ['dueDate', 'residual'], limit: 200, order: 'dueDate asc',
  })).records;
  const methods = ['cash', 'cash', 'cash', 'cash', 'vodafone_cash', 'instapay', 'cash', 'vodafone_cash'];
  const anchorMonth = monthOf(ANCHOR);
  const prevMonth = monthOf(addDays(anchorMonth, -1));
  const desk = await Api.login(CENTER_URL, STAFF.reception.login, STAFF_PASSWORD);
  let paid = 0;
  const todaysPayers: Kid[] = [];
  for (const k of kids) {
    const items = (await openCharges(k.id!)).filter((it) => it.dueDate <= ANCHOR);
    const months = [...new Set(items.map((it) => monthOf(it.dueDate)))].sort();
    for (const m of months) {
      if (k.payPattern === 'oct_due' && m === anchorMonth) continue;
      if (k.payPattern === 'sep_oct_due' && m >= prevMonth) continue;
      const due = items.filter((it) => monthOf(it.dueDate) === m);
      let amount = due.reduce((a, it) => a + Number(it.residual), 0);
      if (k.payPattern === 'partial' && m === anchorMonth) amount = Math.round(amount / 2 / 50) * 50;
      if (amount <= 0) continue;
      const first = due[0]!.dueDate;
      let date = addDays(first < START ? START : first, between(0, 9));
      if (date > ANCHOR) date = ANCHOR;
      // a few of this month's payments come in today, at the reception desk (the cashier's «ملخص اليوم»)
      const today = m === anchorMonth && todaysPayers.length < 6 && k.payPattern === 'all' && k.i % 7 === 3;
      if (today) { date = ANCHOR; todaysPayers.push(k); }
      const who = today ? desk : api;
      const r = await who.json<{ paymentId: number }>('POST', API.billing.collect, { studentId: k.id, amount, method: pick(methods), paymentDate: date, ...(chance(0.15) ? { notes: 'دفع ولي الأمر' } : {}) },
        { 'Idempotency-Key': `showcase-${k.id}-${m}` });
      paid++;
      if (today) facts.paymentIds[`today${todaysPayers.length}`] = r.paymentId;
    }
  }
  console.log(`  ${paid} payments (${todaysPayers.length} today at the desk)`);

  // the refund: a third-preparatory student moved to another city; this month refunded, a deduction kept
  const leaver = kids.find((k) => k.grade === 'prep3' && k.payPattern === 'all' && !k.sibling && !k.joinLate)!;
  const open = await api.post<{ candidates: { id: number; periodMonth: string | null; paidAmount: number; autoCancelled: boolean }[] }>(API.refunds.preview, { studentId: leaver.id, deactivate: true });
  const chargeIds = open.candidates.filter((c) => (c.periodMonth ?? '') >= anchorMonth && c.paidAmount > 0 && !c.autoCancelled).map((c) => c.id);
  const preview = await api.post<{ refundable: number }>(API.refunds.preview, { studentId: leaver.id, deactivate: true, chargeIds });
  if (preview.refundable < 100) throw new Error(`refund: only ${preview.refundable} refundable for ${leaver.nameAr}`);
  const refundAmount = Math.floor((preview.refundable - 50) / 50) * 50;
  const refund = await api.json<{ refundId: number }>('POST', API.refunds.create, {
    studentId: leaver.id, deactivate: true, chargeIds, amount: refundAmount, deduction: 50,
    method: 'cash', refundDate: addDays(ANCHOR, -3), reason: 'انتقال الأسرة إلى محافظة أخرى',
  }, { 'Idempotency-Key': `showcase-refund-${leaver.id}` });
  facts.refundId = refund.refundId;
  facts.students['refunded'] = leaver.id!;

  /* ---------------- exams */
  step('exams: two published per group, with results; results links');
  const exams: SeedFacts['exams'] = [];
  const examGroups: string[][] = [['math12a', 'math12b'], ['phys12'], ['phys11'], ['eng9'], ['eng11'], ['arab10'], ['math11']];
  const titles: [string, number, number][] = [['اختبار الوحدة الأولى', -30, 20], ['اختبار شهر ' + monthName(prevMonth), -6, 30]];
  for (const gs of examGroups) {
    for (const [title, offset, max] of titles) {
      let date = addDays(ANCHOR, offset);
      const g0 = GROUPS.find((g) => g.key === gs[0])!;
      // on a day the group meets
      while (!g0.slots.some(([k]) => day(k) === weekdayOf(date))) date = addDays(date, -1);
      const made = await api.post<CreateExamsResponse>(API.exams.create, { groupIds: gs.map((k) => groupIds[k]), title, examDate: date, maxScore: max });
      for (const e of made.exams) {
        const key = Object.entries(groupIds).find(([, id]) => id === e.groupId)![0];
        const members = kids.filter((k) => k.groups.includes(key) && memberOn(k, GROUPS.find((g) => g.key === key)!, date) && k.id !== leaver.id);
        const results = members.map((k, n) => (n === 4 && chance(0.7)
          ? { studentId: k.id, score: null, absent: true }
          : { studentId: k.id, score: Math.max(0, Math.min(max, Math.round((k.skill + (rnd() - 0.45) * 0.25) * max * 2) / 2)), absent: false }));
        await api.put(API.exams.results(e.id), { results });
        await api.post(API.exams.publish(e.id), {});
        exams.push({ id: e.id, groupKey: key, title });
      }
    }
  }
  facts.exams = exams;
  const star = kids.filter((k) => k.grade === 'sec3' && k.groups.includes('phys12')).sort((a, b) => b.skill - a.skill)[0]!;
  facts.students['star'] = star.id!;
  for (const k of [star, ...kids.filter((x) => x.grade === 'sec2').slice(0, 2)]) {
    const link = await api.post<ResultsLinkResponse>(API.marks.regenerateLink(k.id!));
    facts.resultsTokens[String(k.id)] = new URL(link.resultsUrl).pathname.split('/s/')[1]!;
  }

  /* ---------------- WhatsApp Business: connected to the fake Meta, templates approved, sends and chats */
  step('WhatsApp Business: connected (fake Meta), templates approved, one-click reminders with ticks, chats, an opt-out');
  const meta = await pwRequest.newContext();
  const metaPost = async <T = unknown>(path: string, data: unknown): Promise<T> => {
    const r = await meta.post(`${FAKES.meta}${path}`, { data });
    if (!r.ok()) throw new Error(`fake Meta ${path}: ${r.status()} ${await r.text()}`);
    return (await r.json()) as T;
  };
  await metaPost('/__env', { pairSpacingMs: 0, approveDelayMs: 0 });
  const { FAKE_META_ACCOUNT: acct } = await import('../../apps/api/test/fakes/fake-meta-graph.js');
  await api.put(WA_PATHS.settings, { phoneNumberId: acct.phoneNumberId, wabaId: acct.wabaId, appId: acct.appId, token: acct.token, appSecret: acct.appSecret });
  await api.post(WA_PATHS.webhook, {});
  await api.post(WA_PATHS.templatesSubmit, {});
  for (let t = 0; ; t++) {
    const tpl = await api.post<{ templates: { status: string }[] }>(WA_PATHS.templatesSync, {});
    if (tpl.templates.filter((x) => x.status === 'approved').length >= 10) break;
    if (t > 30) throw new Error('templates not approved');
    await sleep(1000);
  }
  await api.post(WA_PATHS.acceptNotice, { version: WHATSAPP_PROCESSOR_NOTICE.version });
  await api.put(WA_PATHS.settings, { enabled: true, chatEnabled: true });

  // one-click reminders: today's absences of math 12-A, then the overdue dues
  const sent: { wamidTo: string; logId: number }[] = [];
  const clientKey = (s: string) => `showcase-${s}`.padEnd(16, '0').slice(0, 64);
  const absences = await api.get<{ studentId: number; sessionId: number; date: string; phone: string | null }[]>(`${API.reminders.absences}?date=${ANCHOR}`);
  for (const a of absences.filter((x) => x.phone)) {
    const r = await api.post<{ logId: number }>(API.reminders.send, { kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId, date: a.date }, clientKey: clientKey(`abs-${a.studentId}-${a.sessionId}`) });
    sent.push({ wamidTo: a.phone!.replace('+', ''), logId: r.logId });
    facts.students['absentToday'] ??= a.studentId;
  }
  const dues = await api.get<{ studentId: number; installmentIds: number[]; phone: string | null; overdue: number }[]>(`${API.reminders.dues}?scope=overdue`);
  for (const d of dues.filter((x) => x.phone).slice(0, 7)) {
    const r = await api.post<{ logId: number }>(API.reminders.send, { kind: 'due', studentId: d.studentId, ref: { installmentIds: d.installmentIds }, clientKey: clientKey(`due-${d.studentId}`) });
    sent.push({ wamidTo: d.phone!.replace('+', ''), logId: r.logId });
  }
  facts.students['overdueReminded'] = dues[0]?.studentId ?? 0;
  facts.students['overdueNotReminded'] = dues.filter((x) => x.phone)[8]?.studentId ?? dues.at(-1)?.studentId ?? 0;
  // Meta's status webhooks: sent → delivered come by themselves; most are then read
  await sleep(2500);
  const outbox = await (await meta.get(`${FAKES.meta}/__messages`)).json() as { wamid: string; to: string; type: string; status: string }[];
  let n = 0;
  for (const m of outbox) {
    if (m.type !== 'template') continue;
    if (n++ % 4 !== 3) await metaPost('/__status', { wamid: m.wamid, status: 'read' });
  }

  // the guardians write: a question, a homework photo, a voice note, a medical certificate, a reply to the absence notice
  const sec3 = kids.filter((k) => k.grade === 'sec3');
  const g = (k: Kid) => `20${k.guardianPhone.slice(1)}`;
  const writers: { k: Kid; msgs: Record<string, unknown>[]; reply: string | null }[] = [
    { k: sec3[5]!, msgs: [{ type: 'text', text: 'السلام عليكم، هل توجد حصة مراجعة إضافية قبل اختبار الشهر؟', name: sec3[5]!.guardianName }],
      reply: 'وعليكم السلام، نعم: حصة مراجعة يوم الخميس الساعة 6 مساءً في القاعة 1.' },
    { k: sec3[10]!, msgs: [{ type: 'image', media: (await homeworkPng()).toString('base64'), mime: 'image/png', caption: 'واجب الرياضيات، هل الحل صحيح؟', name: sec3[10]!.guardianName }],
      reply: 'الحل صحيح، أحسنت. سيراجعه أ. أحمد سمير في الحصة.' },
    { k: sec3[13]!, msgs: [{ type: 'voice', media: WA_QA_MEDIA.voiceOgg.toString('base64'), mime: 'audio/ogg; codecs=opus', name: sec3[13]!.guardianName }],
      reply: 'تم، شكرًا لحضرتك. سنبلغ المدرس.' },
    { k: kids.find((x) => x.grade === 'sec2')!, msgs: [{ type: 'document', media: pdf('Medical certificate').toString('base64'), mime: 'application/pdf', filename: 'شهادة طبية.pdf', caption: 'شهادة طبية عن غياب الأسبوع الماضي', name: kids.find((x) => x.grade === 'sec2')!.guardianName }],
      reply: 'تم الاستلام، وسُجّل الغياب بعذر. نتمنى له الشفاء.' },
  ];
  for (const w of writers) for (const m of w.msgs) await metaPost('/__inbound', { from: g(w.k), ...m });
  const absentKid = kidById.get(facts.students['absentToday'] ?? 0);
  if (absentKid) {
    await metaPost('/__inbound', { from: g(absentKid), type: 'text', text: `أعتذر عن غياب ${absentKid.nameAr.split(' ')[0]} اليوم، كان مريضًا. هل يمكنه تعويض الحصة مع المجموعة (ب)؟`, name: absentKid.guardianName });
  }
  const optOut = kids.find((x) => x.grade === 'prep3' && x !== leaver)!;
  await metaPost('/__inbound', { from: g(optOut), type: 'text', text: 'إيقاف', name: optOut.guardianName });
  await sleep(2500);
  const convs = (await api.get<{ items: { id: number; phone: string }[] }>(CHAT_PATHS.conversations)).items;
  const convOf = (k: Kid) => convs.find((c) => c.phone === `+${g(k)}`)?.id ?? 0;
  for (const [i, w] of writers.entries()) {
    const id = convOf(w.k);
    if (!id) continue;
    facts.conversations[`c${i + 1}`] = id;
    if (w.reply) await api.post(CHAT_PATHS.messages(id), { text: w.reply, clientKey: clientKey(`chat-${id}`) });
    await api.post(CHAT_PATHS.read(id), {});
  }
  if (absentKid) facts.conversations['absence'] = convOf(absentKid);
  const optId = convOf(optOut);
  if (optId) {
    facts.conversations['optOut'] = optId;
    await api.patch(CHAT_PATHS.conversation(optId), { optedOut: true });
  }
  facts.guardians = Object.fromEntries(writers.map((w, i) => [`c${i + 1}`, w.k.guardianPhone]));
  // a conversation the center opened (a fees message) that no guardian answered: its reply window is closed
  const quiet = convs.find((c) => !Object.values(facts.conversations).includes(c.id) && c.phone !== `+${g(optOut)}`);
  if (quiet) facts.conversations['closed'] = quiet.id;
  await meta.dispose();

  /* ---------------- portal */
  step('the portal: the processor notice accepted, open to guardians and students, every section');
  await api.post(API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version });
  await api.put(API.portalAdmin.settings, { enabled: true, allowGuardians: true, allowStudents: true, showMoney: true });
  const family = kids.find((k) => k.sibling && k.grade === 'sec3')!;
  facts.students['portalChild'] = family.id!;
  facts.guardians['portal'] = family.guardianPhone;

  /* ---------------- the center's website */
  step('the website: the starter site («أكاديمي»), teachers, courses, contact, English, published');
  const site = await buildSite(api, kids, groupIds, teachers);
  facts.site = site;

  /* ---------------- LMS */
  step('the learning platform: connected to the fake LMS, courses mapped to the third secondary, accounts');
  const lmsCtl = await pwRequest.newContext();
  // every student with a mobile has an account on the platform, but two (the «تحتاج متابعة» of the list)
  const withPhone = kids.filter((k) => k.phone && k.grade !== 'prep3');
  const accounts = withPhone.filter((_, n) => n !== 5 && n !== 29).map((k) => ({ k, accountNumber: `2026${String(1000 + k.i)}` }));
  await lmsCtl.post(`${FAKES.lms}/__accounts`, { data: accounts.map((a) => ({ phone: `+20${a.k.phone!.slice(1)}`, accountNumber: a.accountNumber, displayName: a.k.nameAr })) });
  await lmsCtl.dispose();
  await api.put(API.lms.settings, { publicKey: 'pk_lmsdev_alnour2026', secret: 'showcase-lms-secret', environment: 'production', confirmProduction: true });
  await api.post(API.lms.settingsTest, {});
  await api.put(API.lms.settings, { instanceId: 1001, enabled: true, syncFromMonth: anchorMonth, environment: 'production', confirmProduction: true });
  await api.get(`${API.lms.catalog}?refresh=1`);
  const months = [anchorMonth, monthOf(addDays(anchorMonth, 32))];
  await api.put(API.lms.mappings, {
    set: months.flatMap((m) => [
      { gradeId: gradeId('sec3'), subjectId: null, periodMonth: m, courseId: 9001, groupId: 9501 },
      { gradeId: gradeId('sec2'), subjectId: null, periodMonth: m, courseId: 9003, groupId: 9503 },
      { gradeId: gradeId('sec1'), subjectId: null, periodMonth: m, courseId: 9004 },
      { gradeId: gradeId('prep3'), subjectId: null, periodMonth: m, courseId: null },
    ]),
  });
  for (const a of accounts) await api.raw('PUT', API.lms.studentAccount(a.k.id!), { accountNumber: a.accountNumber, force: true });

  /* ---------------- subscription: «باقة التعلّم» + one storage pack, paid at a Fawry outlet (cart), the 19th day of its month */
  step('the center\'s subscription: billing details, «باقة التعلّم» with one extra storage pack paid at a Fawry outlet, active, its 19th day of 30');
  await api.put(API.saas.subscriptionBilling.details, {
    legalName: CENTER.nameAr, legalNameEn: CENTER.nameEn, phone: STAFF.owner.phone, email: 'billing@alnour.example', lang: 'ar',
    address: { street: '14 شارع مصدق', city: 'الدقي', governorate: 'الجيزة' },
  });
  // the console locks the trial so that the owner's order is a reactivation: a paid period from today, the plan and the
  // pack at once (e2e/helpers/plans-world.ts paidCenter, the way production reaches a paying center on the Learning plan)
  await lockForReactivation(platform, made.tenantId);
  const order = await payOrder(api, { period: 'month', planCode: SAAS_LEARNING_PLAN, addons: { [SAAS_STORAGE_ADDON]: 1 } });
  facts.invoiceRef = order.order.ref;
  for (let t = 0; ; t++) {
    const sub = await api.get<{ state: string }>(API.saas.subscription);
    if (sub.state === 'active') break;
    if (t > 30) throw new Error(`subscription not active: ${JSON.stringify(sub).slice(0, 300)}`);
    await sleep(1000);
  }
  midPeriod(made.tenantId, ANCHOR);

  /* ---------------- «التعلّم» */
  step('«التعلّم»: courses, units and lessons, the question bank and quizzes, two lectures (the real transcode worker), the learners and their progress');
  const physLearners = kids.filter((k) => k.groups.includes('phys12') && k.id !== star.id && !k.sibling).slice(0, 5);
  const learnRoles = ['learn.ar-phone', 'learn.en-phone', 'learn.ar-desk', 'learn.en-desk', 'learn.clip'];
  facts.learning = await seedLearning({
    owner: api, tenantId: made.tenantId, anchor: ANCHOR, teachers, subjects, grades: facts.grades!, groups: groupIds,
    learners: Object.fromEntries(learnRoles.map((role, n) => [role, { id: physLearners[n]!.id!, name: physLearners[n]!.nameAr }])),
  });
  // Phase 11 (W2): the help pictures' extras — Phase 9b question types, a quiz with an essay the learners submit, a
  // student's devices and a protection alert (scripts/showcase/help-extras.ts; .tmp/showcase/help-extras.json)
  await seedHelpExtras(api, facts as SeedFacts);

  /* ---------------- the rest: cards printed, the onboarding, an announcement */
  step('the rest: student cards printed, an announcement to the staff');
  await api.post(API.onboarding.cardsPrinted, {});
  await api.post(API.announcements.create, {
    title: 'اجتماع أولياء أمور الثالث الثانوي', body: `يوم الخميس القادم الساعة 7 مساءً في القاعة 1، لمناقشة خطة المراجعة النهائية.`, audience: { all: true },
  });

  /* ---------------- the website's inquiries «طلبات الالتحاق», sent through the public form like a visitor */
  step('the website\'s inquiries: three visitors write through the public form');
  const visitor = await pwRequest.newContext({ baseURL: CENTER_URL, extraHTTPHeaders: { 'X-ECMS': '1', Origin: CENTER_URL } });
  const asks: Record<string, unknown>[] = [
    { kind: 'registration', studentName: 'زينة محمود عبد الهادي', guardianName: 'محمود عبد الهادي', phone: '01000003001', gradeId: gradeId('sec3'), subjectId: subjects['physics'],
      courseSlug: 'phys-12', message: 'نرغب في التسجيل في مجموعة الفيزياء للثالث الثانوي.', lang: 'ar', consent: true, sourcePath: '/courses/phys-12' },
    { kind: 'inquiry', studentName: 'عمر خالد يسري', guardianName: 'خالد يسري', phone: '01000003002', gradeId: gradeId('prep3'),
      message: 'هل توجد مجموعة لغة إنجليزية يوم الجمعة صباحًا؟', lang: 'ar', consent: true, sourcePath: '/contact' },
    { kind: 'registration', studentName: 'ليلى أشرف كمال', guardianName: 'أشرف كمال', phone: '01000003003', gradeId: gradeId('sec2'), subjectId: subjects['math'],
      courseSlug: 'math-11', message: '', lang: 'ar', consent: true, sourcePath: '/courses/math-11' },
  ];
  for (const ask of asks) {
    const tok = await (await visitor.get(API.publicSite.formToken)).json() as { token: string };
    await sleep(3200);
    const r = await visitor.post(API.publicSite.inquiries, { data: { ...ask, formToken: tok.token } });
    if (!r.ok()) throw new Error(`inquiry: ${r.status()} ${await r.text()}`);
  }
  await visitor.dispose();

  /* ---------------- the twins: the same center's name on two more hosts, for the flows that change a center for good */
  step('the twins: «مركز النور التعليمي» on a trial (checkout, the starter site, the import), with a Fawry reference, and paying on «الباقة الأساسية»');
  await setPlatformSetting<{ mode: string; hourlyCap: number; dailyCap: number }>(platform, 'signup', (v) => ({ ...v, mode: 'instant', hourlyCap: 1000, dailyCap: 10_000 }));
  for (const twin of [{ ...TWINS.trial, kind: 'trial' }, { ...TWINS.fawry, kind: 'fawry' }, { ...TWINS.basic, kind: 'basic' }] as const) {
    const t = await platform.post<CreateTenantResponse>(API.platform.tenants, {
      slug: twin.slug, nameAr: CENTER.nameAr, nameEn: CENTER.nameEn, ownerName: STAFF.owner.name, ownerPhone: twin.owner, ownerPassword: STAFF_PASSWORD,
      ...(twin.kind === 'basic' ? { subscription: { planCode: SAAS_BASIC_PLAN } } : {}),
    });
    for (let n = 0; (await platform.get<ProvisionStatus>(API.platform.tenantStatus(t.tenantId))).status !== 'active'; n++) {
      if (n > 180) throw new Error(`provisioning ${twin.slug}`);
      await sleep(500);
    }
    await setPlatformSetting<{ enabled: boolean; testTenantIds: number[] }>(platform, 'billing', (v) => ({ ...v, testTenantIds: [...new Set([...v.testTenantIds, t.tenantId])] }));
    const tw = await Api.login(twinUrl(twin.slug), twin.owner, STAFF_PASSWORD);
    await tw.json('PATCH', API.settings.center, { phone: CENTER.phone, address: CENTER.address.ar, governorate: 'giza', brand: '#0F5363', receiptPaper: '80mm' });
    const lr = await tw.ctx.fetch(API.settings.centerLogo, {
      method: 'PUT', headers: { Authorization: `Bearer ${(tw as unknown as { token: string }).token}` },
      multipart: { file: { name: 'alnour-logo.png', mimeType: 'image/png', buffer: logo } },
    });
    if (!lr.ok()) throw new Error(`twin logo: ${lr.status()}`);
    if (twin.kind !== 'trial') {
      await tw.put(API.saas.subscriptionBilling.details, {
        legalName: CENTER.nameAr, legalNameEn: CENTER.nameEn, phone: twin.owner, email: 'billing@alnour.example', lang: 'ar',
        address: { street: '14 شارع مصدق', city: 'الدقي', governorate: 'الجيزة' },
      });
    }
    // a yearly order of «باقة التعلّم» waiting at a Fawry outlet (its reference issued, not paid yet)
    if (twin.kind === 'fawry') facts.fawryOrderRef = await pendingReference(tw, { period: 'year', planCode: SAAS_LEARNING_PLAN });
    // a paying center on «الباقة الأساسية», on the 19th day of its month: «ترقية إلى باقة التعلّم» quotes 12 days of 30
    if (twin.kind === 'basic') {
      await lockForReactivation(platform, t.tenantId);
      await payOrder(tw, { period: 'month', planCode: SAAS_BASIC_PLAN });
      midPeriod(t.tenantId, ANCHOR);
    }
    await tw.dispose();
  }

  // the students the shots act on (one per view where a shot changes data: the desk's collection, the kiosk's scan)
  // students who owe this month and nobody else acts on: one per view of the desk's collection, and one for its clip
  const taken = new Set(Object.values(facts.students));
  const actors = kids.filter((k) => ['oct_due', 'sep_oct_due'].includes(k.payPattern) && !k.plan && !k.sibling && !taken.has(k.id!) && k.id !== leaver.id);
  if (actors.length < 5) throw new Error(`only ${actors.length} students owe this month: the collection actors need 5`);
  ['collect.ar-desk', 'collect.en-desk', 'collect.ar-phone', 'collect.en-phone', 'collect.clip'].forEach((key, n) => { facts.students[key] = actors[n]!.id!; });
  const runners = kids.filter((k) => k.groups.includes('phys12')).slice(11);
  ['kiosk.ar-desk', 'kiosk.en-desk', 'kiosk.clip', 'absence.clip'].forEach((key, n) => { if (runners[n]) facts.students[key] = runners[n]!.id!; });
  facts.students['sample'] = sec3[0]!.id!;
  // the portal's families: each view's guardian meets the privacy notice once (the help steps), the feature shots theirs
  const elders = [kids[0]!, kids[3]!, kids[8]!, kids[13]!];
  elders.push(kids[23]!);
  ['portal.ar-phone', 'portal.en-phone', 'portalFeat.ar-phone', 'portalFeat.en-phone', 'portal.clip'].forEach((key, n) => { facts.students[key] = elders[n]!.id!; });
  facts.students['installments'] = kids.find((k) => k.plan === 'installments')!.id!;

  /* ---------------- R6 (2026-10-27): the owner's center reset offered, as in production; two teachers' photos */
  step('R6: «إعادة تهيئة بيانات المركز» offered to the owner (centerReset.owner, as production); the math and physics teachers\' photos, shown in the portal with their consent');
  await setPlatformSetting<{ owner: boolean }>(platform, 'centerReset', (v) => ({ ...v, owner: true }));
  for (const [n, key] of (['math', 'physics'] as const).entries()) {
    // «إعداداتي» as the teacher does it: an abstract picture (lib/art.ts, never a face), then «اعرض صورتي للطلاب وأولياء الأمور في البوابة»
    const me = await Api.login(CENTER_URL, teacherUsers[key]!.login, STAFF_PASSWORD);
    const { v256, v64 } = await avatarWebp(n);
    const r = await me.ctx.fetch(API.me.avatar, {
      method: 'PUT', headers: { Authorization: `Bearer ${me.auth.accessToken}` },
      multipart: { v256: { name: 'v256.webp', mimeType: 'image/webp', buffer: v256 }, v64: { name: 'v64.webp', mimeType: 'image/webp', buffer: v64 } },
    });
    if (!r.ok()) throw new Error(`teacher photo (${key}): ${r.status()} ${await r.text()}`);
    await me.patch(API.me.profile, { portalPhotoConsent: true });
    await me.dispose();
  }

  /* ---------------- «الكتب والمذكرات» (2026-10-29): items, a goods receipt, today's desk, pre-orders, a return, a count */
  step('«الكتب والمذكرات»: a supplier, seven items (ISBN / EAN / internal codes; two free for enrolled students), a goods receipt, today\'s desk sales and free copies, a «بيع سريع», two pre-orders, a return, a write-off, an open count');
  facts.books = await seedBooks(api, desk, kids, groupIds, subjects, facts.grades!);

  /* ---------------- «الحسابات» (2026-10-29): the back office's months, today's two shifts, the approvals, a manual journal */
  step('«الحسابات»: an accountant, a second drawer and two income categories; last month\'s and this month\'s expenses, a hall rental, a bank deposit, the owner\'s withdrawal; today the secretary\'s shift closed 10 EGP short and the desk\'s shift open (an expense approved, one waiting); the reconciliation');
  {
    // the shifts' receipts: students with something due this month, never the students the other shots act on
    const reserved = new Set<number>([...Object.values(facts.students), ...Object.values(facts.books!.students)]);
    const payers = kids.filter((k) => k.payPattern !== 'all' && !reserved.has(k.id!)).map((k) => k.id!);
    facts.accounting = await seedAccounting({ api, desk, tenantId: made.tenantId, secretaryLogin: facts.users.secretary.login, anchor: ANCHOR, payers, bookItems: facts.books!.items, supplierId: facts.books!.supplierId, receiptId: facts.books!.receiptId });
  }

  facts.clock = { start: seedStart, end: new Date().toISOString(), steps: stepTimes };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(resolve(OUT, 'seed.json'), JSON.stringify(facts, null, 2));
  await closeArt();
  await desk.dispose();
  await api.dispose();
  await platform.dispose();
  console.log(`\nseeded ${CENTER_URL} — facts in .tmp/showcase/seed.json`);
}

/**
 * «الكتب والمذكرات» (docs/INVENTORY.md), through the real API as the center would: the owner creates the supplier and
 * the items (the hooks check each ISBN / EAN and give the handouts an internal `29…` code), receives the stock with its
 * costs; the reception desk sells and hands over free copies today (the cashier's «ملخص اليوم»), makes a «بيع سريع» to a
 * walk-in buyer and two pre-orders (one reserved at once, one waiting for stock that has not come); the owner takes one
 * sold book back (restocked: its money becomes the student's credit), writes off a damaged handout and opens a stock
 * count with three lines counted. Every name, number and phone is fictitious (0100000xxxx). The third-secondary student
 * n = 12 (math 12-A and physics 12) is left due BOTH free handouts, with the ready pre-order: the reception shots' student.
 */
async function seedBooks(api: Api, desk: Api, kids: Kid[], groupIds: Record<string, number>, subjects: Record<string, number>, grades: Record<string, number>): Promise<NonNullable<SeedFacts['books']>> {
  const create = async (model: string, values: Record<string, unknown>) => (await api.post<{ id: number }>(API.m(model), values)).id;
  const ean = (body: string) => `${body}${eanCheckDigit(body)}`;
  const supplierId = await create('inv-supplier', { name: 'مكتبة الأمل للتوزيع', contactName: 'حسام عبد الله', phone: '01000003001', notes: 'توريد الكتب الخارجية والمذكرات المطبوعة' });
  type ItemDef = { key: string; values: Record<string, unknown>; price: number };
  const defs: ItemDef[] = [
    { key: 'physBook', price: 140, values: { nameAr: 'كتاب الفيزياء — الصف الثالث الثانوي', nameEn: 'Physics — Secondary 3', kind: 'book', barcode: ean('978977900011'), subjectId: subjects['physics'], gradeId: grades['sec3'], reorderLevel: 5 } },
    { key: 'physHandout', price: 40, values: { nameAr: 'مذكرة المراجعة النهائية — فيزياء الثالث الثانوي', nameEn: 'Final revision handout — Physics, Secondary 3', kind: 'handout', freeForEnrolled: true, groupId: groupIds['phys12'] } },
    { key: 'mathBook', price: 130, values: { nameAr: 'كتاب الرياضيات البحتة — الصف الثالث الثانوي', nameEn: 'Pure mathematics — Secondary 3', kind: 'book', barcode: ean('978977900028'), subjectId: subjects['math'], gradeId: grades['sec3'], reorderLevel: 5 } },
    { key: 'mathHandout', price: 35, values: { nameAr: 'مذكرة التفاضل والتكامل — الوحدة الأولى', nameEn: 'Calculus handout — Unit 1', kind: 'handout', freeForEnrolled: true, subjectId: subjects['math'], gradeId: grades['sec3'] } },
    { key: 'engBook', price: 90, values: { nameAr: 'كتاب قواعد اللغة الإنجليزية — الثالث الإعدادي', nameEn: 'English grammar — Preparatory 3', kind: 'book', barcode: ean('622100000451'), subjectId: subjects['english'], gradeId: grades['prep3'] } },
    { key: 'workbook', price: 25, values: { nameAr: 'كراسة تدريبات النحو — الأول الثانوي', nameEn: 'Arabic grammar workbook — Secondary 1', kind: 'other', subjectId: subjects['arabic'], gradeId: grades['sec1'], reorderLevel: 10 } },
    { key: 'phys11Handout', price: 45, values: { nameAr: 'مذكرة الفيزياء — الثاني الثانوي، الفصل الأول', nameEn: 'Physics handout — Secondary 2, term 1', kind: 'handout', groupId: groupIds['phys11'] } },
  ];
  const items: Record<string, number> = {};
  const price: Record<string, number> = {};
  for (const d of defs) {
    items[d.key] = await create('inv-item', { ...d.values, price: d.price });
    price[d.key] = d.price;
  }
  // the goods receipt (with the supplier's invoice and the unit costs); the Secondary 2 handout has not arrived yet
  const receipt = await api.post<GoodsReceiptResponse>(API.inventory.receipts, {
    supplierId, reference: 'INV-2026-0418', receiptDate: addDays(ANCHOR, -6), note: 'توريد بداية الشهر',
    lines: [
      { itemId: items['physBook'], qty: 40, unitCost: 95 }, { itemId: items['physHandout'], qty: 30, unitCost: 12 },
      { itemId: items['mathBook'], qty: 35, unitCost: 90 }, { itemId: items['mathHandout'], qty: 40, unitCost: 10 },
      { itemId: items['engBook'], qty: 20, unitCost: 60 }, { itemId: items['workbook'], qty: 12, unitCost: 15 },
    ],
  });

  const sec3 = kids.filter((k) => k.grade === 'sec3');
  const sec2 = kids.filter((k) => k.grade === 'sec2');
  const prep3 = kids.filter((k) => k.grade === 'prep3');
  const methods = ['cash', 'cash', 'vodafone_cash', 'cash', 'instapay'];
  let n = 0;
  /** one checkout at the reception desk (today): paid lines at their price, free lines one copy each */
  const checkout = async (body: { studentId?: number; walkIn?: { name: string; phone: string } }, lines: CheckoutLine[]) => {
    const total = lines.filter((x) => !x.free).reduce((a, x) => a + price[Object.keys(items).find((k) => items[k] === x.itemId)!]! * x.qty, 0);
    const r = await desk.json<CheckoutResponse>('POST', API.inventory.checkout, {
      ...body, lines, ...(total > 0 ? { method: methods[n % methods.length] } : {}), expectedTotal: total,
    }, { 'Idempotency-Key': `showcase-books-${++n}` });
    return r;
  };
  const free = (key: string): CheckoutLine => ({ itemId: items[key]!, qty: 1, free: true });
  const paid = (key: string, qty = 1): CheckoutLine => ({ itemId: items[key]!, qty, free: false });
  const orders: Partial<Record<'handover' | 'sale' | 'ready' | 'awaiting' | 'returned' | 'walkIn', number>> = {};
  // physics 12 (the third-secondary students n < 17): the free revision handout for most, the book for some; math 12:
  // the free calculus handout, the math book for some. Students 12 (the reception shots') and 14–16 are still due theirs.
  const bookBuyers = [0, 4, 7, 8, 10];
  const orderOf: Record<number, number> = {};
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]) {
    const k = sec3[i]!;
    const lines = [free('physHandout'), free('mathHandout')];
    if (bookBuyers.includes(i)) lines.push(paid('physBook'));
    if ([1, 4, 9].includes(i)) lines.push(paid('mathBook'));
    orderOf[i] = (await checkout({ studentId: k.id! }, lines)).orderId;
  }
  orders.handover = orderOf[5]!;
  orders.sale = orderOf[0]!;
  // the return's student: a physics-book buyer with nothing open, so the returned money stays credit for «استرداد»
  let returner = 4;
  for (const i of bookBuyers.slice(1)) {
    const open = await api.search('installment', { domain: and(['studentId', '=', sec3[i]!.id!], ['residual', '>', 0]), fields: ['id'], limit: 1 });
    if (!open.total) { returner = i; break; }
  }
  orders.returned = orderOf[returner]!;
  for (const i of [17, 19]) await checkout({ studentId: sec3[i]!.id! }, [paid('mathBook'), free('mathHandout')]);
  for (const i of [0, 1, 4]) await checkout({ studentId: prep3[i]!.id! }, [paid('engBook')]);
  // «بيع سريع»: a buyer from outside the center (name and mobile optional)
  orders.walkIn = (await checkout({ walkIn: { name: 'مصطفى عادل', phone: '01000003002' } }, [paid('workbook', 2), paid('engBook')])).orderId;
  // pre-orders: the math book for the reception shots' student (reserved at once: ready), the Secondary 2 handout (waits)
  const pos = sec3[12]!;
  orders.ready = (await desk.post<InvOrderDto>(API.inventory.orders, { studentId: pos.id, lines: [paid('mathBook')], note: 'يستلمه مع مذكرة المراجعة' })).id;
  const waiting = sec2[2]!;
  orders.awaiting = (await desk.post<InvOrderDto>(API.inventory.orders, { studentId: waiting.id, lines: [paid('phys11Handout')] })).id;
  // a return: the student already had the physics book — the copy back on the shelf, its money the student's credit
  const sold = await api.get<InvOrderDto>(API.inventory.order(orders.returned!));
  const line = sold.lines.find((x) => x.itemId === items['physBook'] && !x.free)!;
  await api.json('POST', API.inventory.returnOrder(orders.returned!), { lines: [{ lineId: line.id, qty: 1 }], restock: true, reason: 'لدى الطالب نسخة من الكتاب' },
    { 'Idempotency-Key': 'showcase-books-return-1' });
  // a damaged handout, then this week's stock count, open, with three items counted
  await api.post(API.inventory.adjust, { itemId: items['mathHandout'], qty: -1, kind: 'write_off', reason: 'نسخة تالفة أثناء النقل' });
  const count = await api.post<InvCountDto>(API.inventory.counts, { note: 'جرد نهاية الأسبوع' });
  const lineOf = (key: string) => count.lines.find((x) => x.itemId === items[key])!;
  await api.json('PUT', API.inventory.count(count.id), {
    lines: [
      { lineId: lineOf('physBook').id, counted: lineOf('physBook').expected },
      { lineId: lineOf('mathBook').id, counted: lineOf('mathBook').expected },
      { lineId: lineOf('workbook').id, counted: lineOf('workbook').expected - 1 },
    ],
  });
  console.log(`  ${defs.length} items, receipt ${receipt.receiptNo}, ${n} sales at the desk, pre-orders ready + waiting, a return, count #${count.id}`);
  return {
    items, supplierId, receiptId: receipt.receiptId, countId: count.id,
    orders: orders as NonNullable<SeedFacts['books']>['orders'],
    students: { pos: pos.id!, sale: sec3[0]!.id!, awaiting: waiting.id! },
  };
}

function monthName(month: string): string {
  return ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][Number(month.slice(5, 7)) - 1]!;
}

function section(type: CenterSection['type'], data: Record<string, unknown>, variant?: string): CenterSection {
  const s = newCenterSection(type);
  return { ...s, ...(variant ? { variant } : {}), data: { ...s.data, ...data } } as CenterSection;
}

/** The center's website through the builder's API: the starter drafts, the public profiles, the settings, published. */
async function buildSite(api: Api, kids: Kid[], groupIds: Record<string, number>, teachers: Record<string, number>): Promise<SeedFacts['site']> {
  await api.post(API.website.starter, { themeKey: 'academic' });
  const teacherSlugs: string[] = [];
  for (const t of STAFF.teachers) {
    const slug = t.nameEn.toLowerCase().replace(/[^a-z]+/g, '-');
    await api.put(API.website.teacher(teachers[t.key]!), {
      visible: true, slug, displayName: l(`${t.title === 'ms' ? 'أ.' : 'أ.'} ${t.nameAr}`, `${t.title === 'ms' ? 'Ms.' : 'Mr.'} ${t.nameEn}`), headline: t.headline,
      bio: l(`خبرة ${t.years} عامًا في تدريس المادة، مع متابعة أسبوعية لمستوى كل طالب واختبارات دورية.`,
        `${t.years} years of teaching, with weekly follow-up of every student and regular tests.`),
      qualifications: [l('بكالوريوس التربية', 'B.Ed.'), l('دبلوم مهني في طرق التدريس', 'Professional diploma in teaching methods')], yearsExperience: t.years,
    });
    teacherSlugs.push(slug);
  }
  const courseSlugs: string[] = [];
  const titles: Record<string, L> = {
    math12a: l('الرياضيات — الثالث الثانوي (أ)', 'Mathematics — Secondary 3 (A)'), math12b: l('الرياضيات — الثالث الثانوي (ب)', 'Mathematics — Secondary 3 (B)'),
    phys12: l('الفيزياء — الثالث الثانوي', 'Physics — Secondary 3'), phys11: l('الفيزياء — الثاني الثانوي', 'Physics — Secondary 2'),
    eng9: l('اللغة الإنجليزية — الثالث الإعدادي', 'English — Preparatory 3'), eng11: l('اللغة الإنجليزية — الثاني الثانوي', 'English — Secondary 2'),
    arab10: l('اللغة العربية — الأول الثانوي', 'Arabic — Secondary 1'), math11: l('الرياضيات — الثاني الثانوي', 'Mathematics — Secondary 2'),
  };
  for (const [key, id] of Object.entries(groupIds)) {
    const slug = key.replace(/(\d+)/, '-$1');
    await api.put(API.website.group(id), {
      visible: true, slug, title: titles[key],
      description: l('شرح منظم للمنهج، وتدريبات أسبوعية، واختبار شهري مع إرسال النتائج إلى ولي الأمر.',
        'A structured course with weekly practice and a monthly test, with the results sent to the parent.'),
      showFee: key.startsWith('math12') || key === 'phys12' ? true : null,
    });
    courseSlugs.push(slug);
  }
  await putSettings(api, {
    enabled: true, themeKey: 'academic', langs: ['ar', 'en'],
    contact: {
      address: l(CENTER.address.ar, CENTER.address.en), phones: ['+20233370001', '+201000000001'], whatsapp: '+201000000001', email: 'info@alnour.example',
      map: { lat: 30.0384, lng: 31.2113, url: 'https://maps.google.com/?q=30.0384,31.2113' },
      hours: l('يوميًا من 9 صباحًا إلى 9 مساءً عدا الجمعة', 'Daily 9 am – 9 pm, except Friday'),
    },
    social: { facebook: 'https://www.facebook.com/alnour.example', instagram: null, youtube: null, tiktok: null, x: null },
    footer: { text: l('مركز تعليمي لطلاب المرحلتين الإعدادية والثانوية في الدقي.', 'A learning center for preparatory and secondary students in Dokki.'), links: [] },
  });
  const created = async (kind: string, title: L, slug?: string) => (await api.post<{ id: number }>(API.website.pages, { kind, title, ...(slug ? { slug } : {}) })).id;
  const results = await created('results', l('النتائج', 'Results'));
  const news = await created('news', l('الأخبار', 'News'));
  const docs: Record<number, CenterSection[]> = {
    [results]: [
      section('stats', { title: l('عامنا الدراسي', 'Our year'), items: [
        { value: '8', prefix: l('', ''), suffix: l('', ''), label: l('مجموعات دراسية', 'study groups') },
        { value: '4', prefix: l('', ''), suffix: l('', ''), label: l('مدرسين متخصصين', 'specialist teachers') },
        { value: '2', prefix: l('', ''), suffix: l('', ''), label: l('اختبار شهري لكل مجموعة', 'monthly tests per group') },
      ] }),
    ],
    [news]: [
      section('news', { title: l('أخبار المركز', 'News'), items: [
        { date: addDays(ANCHOR, -10), title: l('بدء مجموعات المراجعة للثالث الثانوي', 'Revision groups for Secondary 3 start'), text: l('تبدأ حصص المراجعة يوم الخميس من كل أسبوع.', 'Revision sessions every Thursday.'), media: null, link: null },
        { date: addDays(ANCHOR, -40), title: l('بدء التسجيل للعام الدراسي الجديد', 'Registration for the new year is open'), text: l('يسعدنا استقبال طلابنا في العام الدراسي الجديد.', 'We welcome our students to the new school year.'), media: null, link: null },
      ] }),
    ],
  };
  for (const [id, sections] of Object.entries(docs)) {
    await savePublishPage(api, Number(id), (cur) => ({ draft: { ...cur.draft, sections }, langs: ['ar', 'en'] }));
  }
  for (const p of await api.get<CenterSitePageListItem[]>(API.website.pages)) {
    if (p.publishedVersionId !== null && p.langs.includes('en')) continue;
    await savePublishPage(api, p.id, (cur) => ({ langs: ['ar', 'en'], draft: cur.draft }));
  }
  await publishSite(api);
  void kids;
  const pages = (await api.get<CenterSitePageListItem[]>(API.website.pages)).map((p) => ({
    id: p.id, kind: p.kind, path: p.kind === 'home' ? '/' : p.kind === 'custom' ? `/p/${p.slug}` : `/${p.kind}`,
  }));
  return { pages, courses: courseSlugs, teachers: teacherSlugs };
}

main().catch(async (e: unknown) => {
  console.error(e);
  await closeArt();
  process.exit(1);
});
