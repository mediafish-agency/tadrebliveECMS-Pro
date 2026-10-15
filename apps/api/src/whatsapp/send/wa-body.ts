/**
 * OWNER: M2 (sending). The body of ONE send (docs/PHASE5-PLAN.md §A «Body choice per send»):
 *   - the conversation window is OPEN (the number wrote to the center within WA_LIMITS.windowHours: wa_conversations
 *     .last_inbound_at) → the center's OWN editable text (the same text the wa.me link carries) as free text, with the
 *     approved template as the `altPayload` M1's worker sends once instead when Meta answers 131047 (the window closed in
 *     between);
 *   - CLOSED (or the text is empty / too long) → the approved template (its named parameters from the same vars,
 *     templateParams + sanitizeParam).
 * The stored text (wa_messages.body, reminder_log.message) is what the recipient reads. Links never get a preview
 * (`preview_url: false`: Meta's crawler must never open a results page or a login link).
 */
import { sql } from 'drizzle-orm';
import {
  WA_LIMITS, WA_TEMPLATE_SET, renderTemplateBody, templateMessage, templateParams, type ReminderVars, type WaTemplateKind, type WaUtilityTemplateDef,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import type { WaAltMessage, WaGraphMessage } from '../core/index.js';
import { one } from '../../modules/billing/sql.js';

export interface WaBody {
  /** wa_messages.kind */
  kind: 'text' | 'template';
  /** the text as the recipient reads it */
  body: string;
  payload: WaGraphMessage;
  /** the template variant (sent once on 131047); null when the payload is the template already */
  altPayload: WaGraphMessage | null;
  alt: WaAltMessage | null;
  templateKind: WaTemplateKind | null;
  templateName: string | null;
  templateLanguage: string | null;
}

/** The utility template of a kind (every send kind has one; never `otp`). */
export const utilityDef = (kind: Exclude<WaTemplateKind, 'otp'>): WaUtilityTemplateDef => WA_TEMPLATE_SET[kind] as WaUtilityTemplateDef;

/** The approved template's send: its rendered body and the Graph `template` message. */
export function templateBody(kind: Exclude<WaTemplateKind, 'otp'>, vars: ReminderVars, redact?: (text: string) => string): WaBody {
  const def = utilityDef(kind);
  const params = templateParams(kind, vars);
  const body = renderTemplateBody(def, params);
  return {
    kind: 'template', body: redact ? redact(body) : body, payload: { type: 'template', template: templateMessage(def, params) }, altPayload: null, alt: null,
    templateKind: kind, templateName: def.name, templateLanguage: 'ar',
  };
}

/**
 * The body of a send (see the file comment). `freeText` = the center's own text (already rendered); `redact` turns a text
 * into what is STORED (the login link's token never rests in the inbox), the payload keeps the real text.
 */
export function chooseBody(o: {
  templateKind: Exclude<WaTemplateKind, 'otp'>;
  vars: ReminderVars;
  freeText: string;
  windowOpen: boolean;
  /** the longest free text allowed (reminders: REMINDER_MESSAGE_MAX) */
  maxText?: number;
  redact?: (text: string) => string;
}): WaBody {
  const tpl = templateBody(o.templateKind, o.vars, o.redact);
  const text = o.freeText.trim();
  if (!o.windowOpen || !text || text.length > Math.min(o.maxText ?? WA_LIMITS.textMax, WA_LIMITS.textMax)) return tpl;
  const stored = o.redact ? o.redact(text) : text;
  return {
    kind: 'text', body: stored, payload: { type: 'text', text: { body: text, preview_url: false } }, altPayload: tpl.payload,
    alt: { body: tpl.body, templateKind: tpl.templateKind, templateName: tpl.templateName, templateLanguage: tpl.templateLanguage },
    templateKind: null, templateName: null, templateLanguage: null,
  };
}

/** Is the number's conversation window open now (it wrote within WA_LIMITS.windowHours)? */
export async function windowOpen(conn: TenantConn, phoneE164: string): Promise<boolean> {
  const r = await one<{ open: boolean }>(conn, sql`
    select (last_inbound_at > now() - make_interval(hours => ${WA_LIMITS.windowHours})) as open from wa_conversations where phone_e164 = ${phoneE164}`);
  return r?.open === true;
}

/** Did the number stop messages (wa_optouts)? */
export async function optedOut(conn: TenantConn, phoneE164: string): Promise<boolean> {
  const r = await one<{ yes: boolean }>(conn, sql`select exists (select 1 from wa_optouts where phone_e164 = ${phoneE164}) as yes`);
  return r?.yes === true;
}

/** The approved Arabic templates of the CURRENT set by kind (the name the payload carries must be the approved one). */
export async function approvedKinds(conn: TenantConn): Promise<Set<WaTemplateKind>> {
  const r = await conn.execute(sql`select kind, name from wa_templates where language = 'ar' and status = 'approved'`);
  const out = new Set<WaTemplateKind>();
  for (const row of r.rows as { kind: WaTemplateKind; name: string }[]) {
    if (row.kind !== 'otp' && WA_TEMPLATE_SET[row.kind]?.name === row.name) out.add(row.kind);
  }
  return out;
}
