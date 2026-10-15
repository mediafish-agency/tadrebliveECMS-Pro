/**
 * The WhatsApp template set every center submits to its own WhatsApp Business account (Phase 5; docs/PHASE5-PLAN.md §A
 * «Templates»). Set `WA_TEMPLATE_SET_V1`, NAMED parameters (`{{student}}`), Egyptian MSA (docs/ARABIC-STYLE.md).
 *
 *   UTILITY (Arabic): absence, due, result, result_student, exam, exam_student — the reminder kinds, their parameters
 *     mapped from REMINDER_PLACEHOLDERS (templateParams) — portal_link (the login link IN THE BODY, so its `#t=` fragment
 *     survives: a URL button would only take a suffix) and contact (opens a conversation from the inbox).
 *   AUTHENTICATION (Arabic + English): otp — Meta's fixed code body, the security recommendation, a 5-minute expiry
 *     footer and a COPY_CODE button.
 *
 * Meta's rules, checked by templateRuleViolations() (and its spec): a body never starts or ends with a parameter; two
 * parameters always have words between them; every parameter is declared once and used once; parameter names are
 * lowercase [a-z0-9_]; ≤ 1024 characters; no run of 3 newlines; enough fixed words for its parameters (≥ 2 per
 * parameter + 1). A parameter VALUE never carries a newline, a tab or a run of spaces (sanitizeParam).
 *
 * A change of wording is a NEW set (version + 1, new names `…_v2`): an approved template is never edited in place —
 * «إرسال القوالب للمراجعة» submits the new set and each kind keeps the old approved one until the new is approved.
 */
import type { ReminderKind } from './api.js';
import { REMINDER_PLACEHOLDERS, type ReminderVars } from './reminders.js';
import type { WaTemplateCategory, WaTemplateKind } from './whatsapp.js';

export const WA_TEMPLATE_SET_VERSION = 1;

export interface WaTemplateParam {
  /** the named parameter (`{{name}}` in the body); for the reminder kinds a REMINDER_PLACEHOLDERS key */
  name: string;
  /** the example Meta's reviewers see (`example.body_text_named_params`) */
  example: string;
}

/** A UTILITY template: one Arabic body with named parameters. */
export interface WaUtilityTemplateDef {
  kind: Exclude<WaTemplateKind, 'otp'>;
  name: string;
  category: 'UTILITY';
  languages: readonly ['ar'];
  body: string;
  params: readonly WaTemplateParam[];
}

/** The AUTHENTICATION template: Meta writes the body («{{1}} هو رمز التحقق الخاص بك.»); ECMS sets the options. */
export interface WaAuthTemplateDef {
  kind: 'otp';
  name: string;
  category: 'AUTHENTICATION';
  languages: readonly ['ar', 'en'];
  codeExpirationMinutes: number;
  addSecurityRecommendation: true;
  button: { type: 'OTP'; otpType: 'COPY_CODE'; text: { ar: string; en: string } };
}

export type WaTemplateDef = WaUtilityTemplateDef | WaAuthTemplateDef;

const PH = Object.fromEntries(Object.values(REMINDER_PLACEHOLDERS).flat().map((p) => [p.key, p.sample])) as Record<string, string>;
const ex = (name: string, example?: string): WaTemplateParam => ({ name, example: sanitizeParam(example ?? PH[name] ?? name) });
const lines = (...l: string[]): string => l.join('\n');

const GREETING_GUARDIAN = 'السيد ولي أمر الطالب المحترم،';
const SIGN_OFF = 'مع تحيات إدارة {{center}}، وتمنياتنا لكم بالتوفيق.';
const RESULT_PARAMS = [ex('student'), ex('group'), ex('date'), ex('recitation'), ex('homework'), ex('link'), ex('center')];
const EXAM_PARAMS = [ex('student'), ex('exam'), ex('group'), ex('date'), ex('score'), ex('max'), ex('percent'), ex('rating'), ex('link'), ex('center')];
const PORTAL_LINK_EXAMPLE = 'https://alnour.ecms.tadreb.live/portal/login#t=k3J9xQ2vT8mN4pR6wZ1aBcD5eF7gH9iJ0kL2mN4oP6q';

const utility = (kind: WaUtilityTemplateDef['kind'], body: string, params: readonly WaTemplateParam[]): WaUtilityTemplateDef =>
  ({ kind, name: `ecms_${kind}_v${WA_TEMPLATE_SET_VERSION}`, category: 'UTILITY', languages: ['ar'], body, params });

/** The set (version 1), one entry per WaTemplateKind. */
export const WA_TEMPLATE_SET_V1: Readonly<Record<WaTemplateKind, WaTemplateDef>> = {
  absence: utility('absence', lines(
    GREETING_GUARDIAN,
    'نحيط سيادتكم علمًا بغياب الطالب {{student}} عن حصة {{group}} يوم {{day}} الموافق {{date}} الساعة {{time}}.',
    'نرجو التكرم بالتواصل معنا للاطمئنان، وإفادتنا بأي ظرف طارئ.',
    SIGN_OFF,
  ), [ex('student'), ex('group'), ex('day'), ex('date'), ex('time'), ex('center')]),
  due: utility('due', lines(
    GREETING_GUARDIAN,
    'نود تذكير سيادتكم بأن مستحقات الطالب {{student}} البالغة {{amount}} واجبة السداد منذ {{due_date}}.',
    'نرجو التكرم بالسداد في أقرب وقت، وإن كنتم قد سددتم بالفعل فنشكركم ونعتذر عن الإزعاج.',
    SIGN_OFF,
  ), [ex('student'), ex('amount'), ex('due_date'), ex('center')]),
  result: utility('result', lines(
    GREETING_GUARDIAN,
    'نحيط سيادتكم علمًا بدرجات الطالب {{student}} في حصة {{group}} بتاريخ {{date}}:',
    'التسميع: {{recitation}}',
    'الواجب: {{homework}}',
    'لمتابعة جميع الدرجات والنتائج: {{link}}',
    SIGN_OFF,
  ), RESULT_PARAMS),
  result_student: utility('result_student', lines(
    'مرحبًا {{student}}،',
    'نرسل إليك درجاتك في حصة {{group}} بتاريخ {{date}}، وهي كما يلي:',
    'التسميع: {{recitation}}',
    'الواجب: {{homework}}',
    'لمتابعة جميع درجاتك ونتائجك: {{link}}',
    SIGN_OFF,
  ), RESULT_PARAMS),
  exam: utility('exam', lines(
    GREETING_GUARDIAN,
    'نحيط سيادتكم علمًا بنتيجة الطالب {{student}} في اختبار {{exam}} بمجموعة {{group}} بتاريخ {{date}}:',
    'الدرجة: {{score}} من {{max}}، بنسبة {{percent}}',
    'التقدير: {{rating}}',
    'لمتابعة جميع الدرجات والنتائج: {{link}}',
    SIGN_OFF,
  ), EXAM_PARAMS),
  exam_student: utility('exam_student', lines(
    'مرحبًا {{student}}،',
    'نرسل إليك نتيجتك في اختبار {{exam}} بمجموعة {{group}} بتاريخ {{date}}، وهي كما يلي:',
    'الدرجة: {{score}} من {{max}}، بنسبة {{percent}}',
    'التقدير: {{rating}}',
    'لمتابعة جميع درجاتك ونتائجك: {{link}}',
    SIGN_OFF,
  ), EXAM_PARAMS),
  portal_link: utility('portal_link', lines(
    'مرحبًا،',
    'هذا رابط الدخول إلى بوابة الطلاب وأولياء الأمور في {{center}}، وهو صالح لمدة 24 ساعة ولمرة واحدة فقط:',
    '{{link}}',
    'نرجو عدم مشاركة هذا الرابط مع أي شخص آخر.',
  ), [ex('center'), ex('link', PORTAL_LINK_EXAMPLE)]),
  contact: utility('contact', lines(
    'السلام عليكم ورحمة الله وبركاته،',
    'تتواصل معكم إدارة {{center}} بخصوص الطالب {{student}}.',
    'يمكنكم الرد على هذه الرسالة مباشرةً للتواصل معنا.',
  ), [ex('center'), ex('student')]),
  otp: {
    kind: 'otp', name: `ecms_otp_v${WA_TEMPLATE_SET_VERSION}`, category: 'AUTHENTICATION', languages: ['ar', 'en'], codeExpirationMinutes: 5,
    addSecurityRecommendation: true, button: { type: 'OTP', otpType: 'COPY_CODE', text: { ar: 'نسخ الرمز', en: 'Copy code' } },
  },
};

/** The current set. */
export const WA_TEMPLATE_SET = WA_TEMPLATE_SET_V1;
export const waTemplateDef = (kind: WaTemplateKind): WaTemplateDef => WA_TEMPLATE_SET[kind];
/** Every (kind, language) pair the set has: one `wa_templates` row each. */
export const waTemplateLanguages = (kind: WaTemplateKind): readonly ('ar' | 'en')[] => WA_TEMPLATE_SET[kind].languages;
export const isUtilityTemplate = (d: WaTemplateDef): d is WaUtilityTemplateDef => d.category === 'UTILITY';

/* ------------------------------------------------------------------ parameter values */

/** A filled parameter that was empty: Meta refuses an empty parameter. */
export const WA_EMPTY_PARAM = '—';
/** A recitation / homework mark that was not entered. */
export const WA_NO_MARK = 'لم تُرصد';

/**
 * A parameter value as Meta accepts it: no newline or tab (each becomes « - » between the parts — `{marks}`' two lines
 * stay readable), no run of spaces, trimmed, at most WA_LIMITS.templateParamMax (300) characters (cut with «…»); empty →
 * WA_EMPTY_PARAM.
 */
export function sanitizeParam(value: string | number | null | undefined): string {
  const s = String(value ?? '')
    .split(/[\r\n\t\v\f]+/).map((part) => part.trim()).filter(Boolean).join(' - ')
    .replace(/[  ]{2,}/g, ' ').trim();
  if (!s) return WA_EMPTY_PARAM;
  return s.length > 300 ? `${s.slice(0, 299)}…` : s;
}

/**
 * The named parameter values of a template from a reminder's vars (absenceReminderVars, dueReminderVars,
 * resultReminderVars, examReminderVars — the same values the wa.me text uses) or, for portal_link / contact, from
 * `{center, link}` / `{center, student}`. Every value through sanitizeParam; a mark not entered → WA_NO_MARK. Throws for
 * `otp` (its only parameter is the code: otpTemplateComponents).
 */
export function templateParams(kind: WaTemplateKind, vars: ReminderVars): Record<string, string> {
  const def = WA_TEMPLATE_SET[kind];
  if (!isUtilityTemplate(def)) throw new Error('templateParams: the otp template takes the code only');
  const out: Record<string, string> = {};
  for (const p of def.params) {
    const v = vars[p.name];
    const empty = v === null || v === undefined || String(v).trim() === '';
    out[p.name] = empty && (p.name === 'recitation' || p.name === 'homework') ? WA_NO_MARK : sanitizeParam(v);
  }
  return out;
}

/**
 * The body as the recipient reads it (stored as the message's text: wa_messages.body, reminder_log.message): every
 * `{{name}}` replaced VERBATIM in one pass (a value holding `{{x}}` or `$&` stays as it is).
 */
export function renderTemplateBody(def: WaUtilityTemplateDef, params: Readonly<Record<string, string>>): string {
  return def.body.replace(/\{\{([a-z0-9_]+)\}\}/g, (token, name: string) => params[name] ?? token);
}

/* ------------------------------------------------------------------ Graph payloads (M1 submits, M2 sends; the fake checks them) */

/** POST /{waba}/message_templates bodies of a definition: one per language. */
export function templateSubmissions(def: WaTemplateDef): Record<string, unknown>[] {
  if (isUtilityTemplate(def)) {
    return [{
      name: def.name, language: 'ar', category: def.category, parameter_format: 'named',
      components: [{ type: 'BODY', text: def.body, example: { body_text_named_params: def.params.map((p) => ({ param_name: p.name, example: p.example })) } }],
    }];
  }
  return def.languages.map((language) => ({
    name: def.name, language, category: def.category,
    components: [
      { type: 'BODY', add_security_recommendation: def.addSecurityRecommendation },
      { type: 'FOOTER', code_expiration_minutes: def.codeExpirationMinutes },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: def.button.text[language] }] },
    ],
  }));
}

/** The `template` object of a POST /{phone}/messages for a utility template. */
export function templateMessage(def: WaUtilityTemplateDef, params: Readonly<Record<string, string>>): Record<string, unknown> {
  return {
    name: def.name, language: { code: 'ar' },
    components: [{ type: 'body', parameters: def.params.map((p) => ({ type: 'text', parameter_name: p.name, text: params[p.name] ?? WA_EMPTY_PARAM })) }],
  };
}

/** The `template` object of a POST /{phone}/messages for the code: the body's {{1}} and the COPY_CODE button both carry it. */
export function otpTemplateMessage(code: string, language: 'ar' | 'en'): Record<string, unknown> {
  const def = WA_TEMPLATE_SET.otp as WaAuthTemplateDef;
  return {
    name: def.name, language: { code: language },
    components: [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
    ],
  };
}

/* ------------------------------------------------------------------ the rules */

const PARAM_RE = /\{\{([^{}]*)\}\}/g;
const NAME_RE = /^[a-z][a-z0-9_]*$/;

/** Meta's template rules a body breaks ([] = none). See the module comment. */
export function templateRuleViolations(def: WaTemplateDef): string[] {
  if (!isUtilityTemplate(def)) {
    const out: string[] = [];
    if (def.codeExpirationMinutes < 1 || def.codeExpirationMinutes > 90) out.push('otp: code expiration 1–90 minutes');
    if (!/^[a-z][a-z0-9_]{0,511}$/.test(def.name)) out.push(`name: ${def.name}`);
    return out;
  }
  const out: string[] = [];
  const body = def.body;
  if (!/^[a-z][a-z0-9_]{0,511}$/.test(def.name)) out.push(`name: ${def.name}`);
  if (body.length > 1024) out.push(`too long: ${body.length}`);
  if (/^\s*\{\{/.test(body)) out.push('starts with a parameter');
  if (/\}\}[\s.,،؛:!?؟)(\-—]*$/.test(body)) out.push('ends with a parameter');
  if (/\n{3,}/.test(body)) out.push('three newlines in a row');
  const used = [...body.matchAll(PARAM_RE)].map((m) => m[1]!);
  for (const name of used) if (!NAME_RE.test(name)) out.push(`parameter name: ${name}`);
  const declared = def.params.map((p) => p.name);
  for (const name of declared) {
    const n = used.filter((u) => u === name).length;
    if (n !== 1) out.push(`parameter ${name} used ${n} times`);
  }
  for (const name of used) if (!declared.includes(name)) out.push(`undeclared parameter: ${name}`);
  // two parameters with no word between them («{{a}} {{b}}», «{{a}}، {{b}}»)
  const between = body.split(PARAM_RE).filter((_, i) => i % 2 === 0).slice(1, -1);
  if (between.some((t) => !/[\p{L}\p{N}]/u.test(t))) out.push('adjacent parameters');
  const words = body.replace(PARAM_RE, ' ').split(/[\s.,،؛:!?؟()\-—]+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (words < 2 * declared.length + 1) out.push(`too few words for its parameters: ${words} for ${declared.length}`);
  for (const p of def.params) {
    if (!p.example || p.example !== sanitizeParam(p.example)) out.push(`example of ${p.name}`);
  }
  return out;
}

/** The reminder kinds' parameters must be placeholders the kind knows (REMINDER_PLACEHOLDERS): the mapping is total. */
export function unmappedTemplateParams(kind: ReminderKind): string[] {
  const def = WA_TEMPLATE_SET[kind] as WaUtilityTemplateDef;
  const known = new Set(REMINDER_PLACEHOLDERS[kind].map((p) => p.key));
  return def.params.map((p) => p.name).filter((n) => !known.has(n));
}

/** The category a template was submitted in (a change to MARKETING by Meta is flagged in the settings). */
export const waTemplateCategory = (kind: WaTemplateKind): WaTemplateCategory => WA_TEMPLATE_SET[kind].category;
