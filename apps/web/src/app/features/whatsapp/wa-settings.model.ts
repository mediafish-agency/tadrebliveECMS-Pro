/**
 * OWNER: W1 (Phase 5). «واتساب للأعمال» settings, pure: the form over WaSettingsDto (the token and the App Secret are
 * WRITE-ONLY — never prefilled, sent only when typed), what a save sends (only what changed), the field rules (the same as
 * whatsapp-schemas.ts WaSettingsWriteSchema; the spec checks they agree), the processor notice's state, the activation
 * lock (notice + token + phone), the connection's state, the setup steps, the templates' rows and the test's answer.
 */
import {
  WA_ERRORS, WA_LIMITS, WA_SEND_KINDS, WA_TEMPLATE_KINDS, waTemplateDef, waTemplateLanguages, waTokenOtherAppMessage,
  type ApiError, type L, type WaErrorCode, type WaSettingsDto, type WaSettingsWrite, type WaTemplateCategory, type WaTemplateDto, type WaTemplateKind, type WaTemplatesResponse,
  type WaTemplateStatus, type WaTestRequest, type WaTestResult,
} from '@ecms/shared';

/** whatsapp-schemas.ts: a Meta id (phone number / WABA / app) is 5–25 digits. */
export const META_ID_RE = /^\d{5,25}$/;
/** whatsapp-schemas.ts: a System User token's characters and bounds (debug_token decides the rest). */
export const TOKEN_RE = /^[A-Za-z0-9_\-.|]{20,1024}$/;
/** whatsapp-schemas.ts: a Meta App Secret is 32 hex characters. */
export const APP_SECRET_RE = /^[0-9a-fA-F]{32}$/;
export const PIN_RE = /^\d{6}$/;

export interface WaSettingsForm {
  phoneNumberId: string;
  wabaId: string;
  appId: string;
  /** write-only: '' = keep the saved token */
  token: string;
  /** write-only: '' = keep the saved App Secret */
  appSecret: string;
  enabled: boolean;
  otpEnabled: boolean;
  autoAbsence: boolean;
  autoAbsenceDelayMin: number | null;
  autoResults: boolean;
  autoResultsDelayMin: number | null;
  autoExams: boolean;
  autoToStudents: boolean;
  chatEnabled: boolean;
  readReceipts: boolean;
  dailyCap: number | null;
}

/** The form of the saved settings (the secrets empty). */
export function settingsForm(s: WaSettingsDto): WaSettingsForm {
  return {
    phoneNumberId: s.phoneNumberId ?? '', wabaId: s.wabaId ?? '', appId: s.appId ?? '', token: '', appSecret: '',
    enabled: s.enabled, otpEnabled: s.otpEnabled, autoAbsence: s.autoAbsence, autoAbsenceDelayMin: s.autoAbsenceDelayMin, autoResults: s.autoResults,
    autoResultsDelayMin: s.autoResultsDelayMin, autoExams: s.autoExams, autoToStudents: s.autoToStudents, chatEnabled: s.chatEnabled,
    readReceipts: s.readReceipts, dailyCap: s.dailyCap,
  };
}

const ID_FIELDS = ['phoneNumberId', 'wabaId', 'appId'] as const;
const FLAG_FIELDS = ['enabled', 'otpEnabled', 'autoAbsence', 'autoResults', 'autoExams', 'autoToStudents', 'chatEnabled', 'readReceipts'] as const;
const NUMBER_FIELDS = ['autoAbsenceDelayMin', 'autoResultsDelayMin', 'dailyCap'] as const;
/** The connection's credentials: any of them in a save means the server tests before it seals. */
export const CREDENTIAL_FIELDS = [...ID_FIELDS, 'token', 'appSecret'] as const;

/** PUT WA_PATHS.settings: only what changed (ids trimmed; the token / App Secret only when typed). */
export function settingsWrite(f: WaSettingsForm, s: WaSettingsDto): WaSettingsWrite {
  const out: WaSettingsWrite = {};
  for (const k of ID_FIELDS) {
    const v = f[k].trim();
    if (v && v !== (s[k] ?? '')) out[k] = v;
  }
  if (f.token.trim()) out.token = f.token.trim();
  if (f.appSecret.trim()) out.appSecret = f.appSecret.trim();
  for (const k of FLAG_FIELDS) if (f[k] !== s[k]) out[k] = f[k];
  for (const k of NUMBER_FIELDS) {
    const v = f[k];
    if (v !== null && v !== s[k]) out[k] = v;
  }
  return out;
}

export const hasCredentials = (w: WaSettingsWrite): boolean => CREDENTIAL_FIELDS.some((k) => w[k] !== undefined);

export type WaProblem = (typeof CREDENTIAL_FIELDS)[number] | (typeof NUMBER_FIELDS)[number];

const whole = (v: number | null, max: number): boolean => v !== null && Number.isInteger(v) && v >= 0 && v <= max;

/** The fields that would be refused (an empty id is fine while nothing is saved: the connection is just not set up). */
export function settingsProblems(f: WaSettingsForm): WaProblem[] {
  const out: WaProblem[] = [];
  for (const k of ID_FIELDS) if (f[k].trim() && !META_ID_RE.test(f[k].trim())) out.push(k);
  if (f.token.trim() && !TOKEN_RE.test(f.token.trim())) out.push('token');
  if (f.appSecret.trim() && !APP_SECRET_RE.test(f.appSecret.trim())) out.push('appSecret');
  if (!whole(f.autoAbsenceDelayMin, WA_LIMITS.autoDelayMaxMin)) out.push('autoAbsenceDelayMin');
  if (!whole(f.autoResultsDelayMin, WA_LIMITS.autoDelayMaxMin)) out.push('autoResultsDelayMin');
  if (!whole(f.dailyCap, WA_LIMITS.dailyCapMax)) out.push('dailyCap');
  return out;
}

/**
 * POST WA_PATHS.test: what is typed and differs from the saved connection (omitted = the stored one). An empty request
 * tests the saved credentials (and refreshes the last test, which may un-pause).
 */
export function testRequest(f: WaSettingsForm, s: WaSettingsDto): WaTestRequest {
  const w = settingsWrite(f, s);
  const out: WaTestRequest = {};
  for (const k of CREDENTIAL_FIELDS) if (w[k] !== undefined) out[k] = w[k];
  return out;
}

/** Something to test with: saved credentials, or every field typed. */
export function canTest(f: WaSettingsForm, s: WaSettingsDto): boolean {
  if (settingsProblems(f).some((p) => (CREDENTIAL_FIELDS as readonly string[]).includes(p))) return false;
  const has = (k: (typeof ID_FIELDS)[number]) => !!f[k].trim() || !!s[k];
  return ID_FIELDS.every(has) && (!!f.token.trim() || s.hasToken) && (!!f.appSecret.trim() || s.appSecretSet);
}

/* ------------------------------------------------------------------ the processor notice and the activation lock */

export type WaNoticeState = 'none' | 'accepted' | 'outdated';

export function noticeState(s: WaSettingsDto): WaNoticeState {
  const v = s.notice.version;
  if (v === null) return 'none';
  return v >= s.notice.current ? 'accepted' : 'outdated';
}

/**
 * What «تفعيل واتساب للأعمال» waits for (true = done): the CURRENT notice, a saved token, a saved phone number id, and
 * the number registered on the Cloud API (M1 refuses enabling an unregistered one: 409 wa_phone_unregistered).
 */
export interface WaEnableNeeds {
  notice: boolean;
  token: boolean;
  phone: boolean;
  registered: boolean;
}

export function enableNeeds(s: WaSettingsDto): WaEnableNeeds {
  return {
    notice: noticeState(s) === 'accepted', token: s.configured && s.hasToken, phone: s.configured && !!s.phoneNumberId,
    registered: s.configured && s.registered === true,
  };
}

/** The switch can be turned ON (an enabled connection can always be turned off). */
export const canEnable = (s: WaSettingsDto): boolean => Object.values(enableNeeds(s)).every(Boolean);

export type WaConnState = 'notConfigured' | 'off' | 'on' | 'paused';

export function connState(s: WaSettingsDto): WaConnState {
  if (!s.configured) return 'notConfigured';
  if (s.enabled && s.pausedReason) return 'paused';
  return s.enabled ? 'on' : 'off';
}

export const CONN_APPEARANCE: Record<WaConnState, 'positive' | 'warning' | 'neutral'> = {
  notConfigured: 'neutral', off: 'neutral', on: 'positive', paused: 'warning',
};

/* ------------------------------------------------------------------ templates */

export type WaTemplateRowStatus = WaTemplateStatus | 'missing';

export interface WaTemplateRow {
  kind: WaTemplateKind;
  language: 'ar' | 'en';
  /** the set's name for it (ecms_<kind>_v<n>), or the center's row's */
  name: string;
  status: WaTemplateRowStatus;
  category: WaTemplateCategory;
  reason: string | null;
  categoryChangedTo: WaTemplateCategory | null;
  /** Meta moved it to MARKETING: flagged */
  marketing: boolean;
  updatedAt: string | null;
}

/**
 * One row per (kind, language) of the set the code ships, in the set's order, with the center's status: the row of the
 * current set version, else its latest one, else «لم يُرسل بعد».
 */
export function templateRows(res: WaTemplatesResponse | null): WaTemplateRow[] {
  const list = res?.templates ?? [];
  const out: WaTemplateRow[] = [];
  for (const kind of WA_TEMPLATE_KINDS) {
    const def = waTemplateDef(kind);
    for (const language of waTemplateLanguages(kind)) {
      const mine = list.filter((t) => t.kind === kind && t.language === language);
      const t: WaTemplateDto | undefined = mine.find((x) => x.setVersion === res?.setVersion) ?? [...mine].sort((a, b) => b.setVersion - a.setVersion)[0];
      out.push({
        kind, language, name: t?.name ?? def.name, status: t?.status ?? 'missing', category: t?.category ?? def.category, reason: t?.reason ?? null,
        categoryChangedTo: t?.categoryChangedTo ?? null, marketing: (t?.categoryChangedTo ?? t?.category) === 'MARKETING', updatedAt: t?.updatedAt ?? null,
      });
    }
  }
  return out;
}

/** «المعتمدة: n من total» */
export function templateSummary(rows: readonly WaTemplateRow[]): { approved: number; total: number } {
  return { approved: rows.filter((r) => r.status === 'approved').length, total: rows.length };
}

/** Every send kind's Arabic template is approved: every «إرسال» can go through the center's number. */
export function sendTemplatesApproved(rows: readonly WaTemplateRow[]): boolean {
  return WA_SEND_KINDS.every((k) => rows.some((r) => r.kind === k && r.language === 'ar' && r.status === 'approved'));
}

export const TEMPLATE_APPEARANCE: Record<WaTemplateRowStatus, 'positive' | 'warning' | 'negative' | 'neutral' | 'info'> = {
  missing: 'neutral', draft: 'neutral', pending: 'info', approved: 'positive', rejected: 'negative', paused: 'warning', disabled: 'negative',
};

/* ------------------------------------------------------------------ the setup steps */

export type WaStepKey = 'creds' | 'webhook' | 'templates' | 'notice' | 'enable';

export interface WaSetupStep {
  key: WaStepKey;
  done: boolean;
}

export function setupSteps(s: WaSettingsDto, rows: readonly WaTemplateRow[]): WaSetupStep[] {
  return [
    { key: 'creds', done: s.configured },
    { key: 'webhook', done: s.configured && !!(s.webhook.verifiedAt || s.webhook.subscribedAt) },
    { key: 'templates', done: s.configured && sendTemplatesApproved(rows) },
    { key: 'notice', done: noticeState(s) === 'accepted' },
    { key: 'enable', done: s.enabled && !s.pausedReason },
  ];
}

/* ------------------------------------------------------------------ «كيف أربط رقم المركز؟» */

/** The steps of «كيف أربط رقم المركز؟» (`whatsapp.help.s<n>`). */
export const WA_HELP_STEPS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] as const;

/**
 * The platform's help article with the full onboarding guide (docs/WHATSAPP.md, P's «the center's step-by-step Meta
 * onboarding guide in Arabic», published as a help post on the platform site).
 */
export const WA_HELP_PATH = '/help/messages/whatsapp-business';

/* ------------------------------------------------------------------ the test */

/** Meta's messaging tier (`TIER_1K`, `TIER_250`, `TIER_UNLIMITED`…) as a count, 'unlimited', or null when unknown. */
export function tierCount(tier: string | null | undefined): number | 'unlimited' | null {
  if (!tier) return null;
  if (/UNLIMITED/i.test(tier)) return 'unlimited';
  const m = /(\d+)\s*([KM]?)/i.exec(tier);
  if (!m) return null;
  const n = Number(m[1]) * (m[2]?.toUpperCase() === 'K' ? 1_000 : m[2]?.toUpperCase() === 'M' ? 1_000_000 : 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const TEST_CHECKS = ['token', 'scopes', 'appSecret', 'phone', 'waba'] as const;
export type WaTestCheck = (typeof TEST_CHECKS)[number];
export const WA_TEST_CHECKS: readonly WaTestCheck[] = TEST_CHECKS;

/** The check a refusal names (M1's 422 codes): the ones before it passed. */
const CODE_CHECK: Readonly<Record<string, WaTestCheck>> = {
  wa_token_invalid: 'token', wa_token_other_app: 'token', wa_scopes_missing: 'scopes', wa_app_secret_invalid: 'appSecret', wa_phone_not_in_waba: 'waba',
};
/** Refusals of valid credentials (every check passed): the number, or the Meta app (R5 Q5), is another center's. */
const CHECKS_PASSED: ReadonlySet<string> = new Set(['wa_phone_in_use', 'wa_app_in_use']);

/**
 * A refused test or save (4xx: 422 wa_test_failed with `details {code, checks}`, wa_token_invalid, wa_scopes_missing,
 * wa_app_secret_invalid, wa_phone_not_in_waba, 409 wa_phone_in_use / wa_app_in_use) as a failed WaTestResult, so the section shows the
 * same check list; without `details.checks` they follow from the code. null for anything else (the toast says it).
 */
export function testFailure(e: unknown): WaTestResult | null {
  const body = (e as { error?: Partial<ApiError> | null } | null)?.error;
  const status = (e as { status?: number } | null)?.status ?? body?.statusCode ?? 0;
  if (!body?.code?.startsWith('wa_') || status < 400 || status >= 500) return null;
  const d = body.details ?? {};
  const code = typeof d['code'] === 'string' ? (d['code'] as string) : body.code;
  const raw = d['checks'] && typeof d['checks'] === 'object' ? (d['checks'] as Partial<Record<WaTestCheck, unknown>>) : null;
  const failed = CODE_CHECK[code];
  const passed = (k: WaTestCheck): boolean => {
    if (raw) return raw[k] === true;
    if (CHECKS_PASSED.has(code)) return true;
    return failed ? TEST_CHECKS.indexOf(k) < TEST_CHECKS.indexOf(failed) : false;
  };
  const checks = Object.fromEntries(TEST_CHECKS.map((k) => [k, passed(k)])) as WaTestResult['checks'];
  // wa_token_other_app: the apps' names (never ids) — the message names them
  const named = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const details = 'tokenApp' in d || 'app' in d ? { details: { tokenApp: named(d['tokenApp']), app: named(d['app']) } } : {};
  return { ok: false, code, checks, scopes: Array.isArray(d['scopes']) ? (d['scopes'] as string[]) : [], tokenExpiresAt: null, phone: null, ...details };
}

/**
 * The text of a refused test or save: WA_ERRORS' own, except `wa_token_other_app`, which names the two apps when Meta
 * said them (waTokenOtherAppMessage); null for a code this build does not know.
 */
export function testFailureText(r: Pick<WaTestResult, 'code' | 'details'>): L | null {
  if (r.code === 'wa_token_other_app') return waTokenOtherAppMessage(r.details);
  return r.code in WA_ERRORS ? WA_ERRORS[r.code as WaErrorCode].message : null;
}

/**
 * The check that failed (for the list's emphasis): the one the code names, else the first not passed once some
 * passed (a list Meta answered); null when nothing was checked (Meta unreachable, a refusal of valid credentials).
 */
export function firstFailedCheck(r: WaTestResult): WaTestCheck | null {
  if (r.ok) return null;
  const named = CODE_CHECK[r.code];
  if (named && !r.checks[named]) return named;
  return TEST_CHECKS.some((k) => r.checks[k]) ? (TEST_CHECKS.find((k) => !r.checks[k]) ?? null) : null;
}
