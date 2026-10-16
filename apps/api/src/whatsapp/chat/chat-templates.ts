/**
 * OWNER: C1. The templates the inbox may send when the 24-hour window is closed (GET /api/chat/templates, the composer's
 * picker; POST …/messages with `template`; POST /api/chat/start).
 *
 * Only the kinds whose parameters the server fills from the conversation alone are usable here: `contact` ({{center}} =
 * the center's Arabic name, {{student}} = the student the message is about — one of the conversation's matches). The
 * reminder kinds need a session / an exam / the dues (M2's one-click sends from their pages), `portal_link` a fresh
 * login link (the portal panel), `otp` a code: none is offered here. A kind is usable once its ARABIC template is
 * APPROVED at Meta (any set version: the current set's name preferred).
 */
import { sql } from 'drizzle-orm';
import {
  WA_TEMPLATE_SET, isUtilityTemplate, renderTemplateBody, templateMessage, templateParams, type ChatTemplateOption, type WaTemplateKind,
  type WaUtilityTemplateDef,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { loadCenter, one, pgArray, rows } from '../../modules/billing/sql.js';
import type { WaGraphMessage } from '../core/index.js';

/** The kinds the inbox may send (see the file comment). */
export const CHAT_TEMPLATE_KINDS: readonly WaTemplateKind[] = ['contact'];

export const isChatTemplateKind = (k: WaTemplateKind): boolean => CHAT_TEMPLATE_KINDS.includes(k);

/** The approved Arabic template name of a kind (the current set's first), or null. */
export async function approvedTemplateName(conn: TenantConn, kind: WaTemplateKind): Promise<string | null> {
  const def = WA_TEMPLATE_SET[kind];
  const r = await one<{ name: string }>(conn, sql`select name from wa_templates where kind = ${kind} and language = 'ar' and status = 'approved'
    order by (name = ${def.name}) desc, set_version desc, id desc limit 1`);
  return r?.name ?? null;
}

/** GET /api/chat/templates: the usable kinds whose Arabic template is approved, with the body as a preview. */
export async function chatTemplateOptions(conn: TenantConn): Promise<ChatTemplateOption[]> {
  const approved = await rows<{ kind: WaTemplateKind; name: string }>(conn, sql`
    select distinct on (kind) kind, name from wa_templates
    where kind = any(${pgArray(CHAT_TEMPLATE_KINDS)}::text[]) and language = 'ar' and status = 'approved'
    order by kind, (name = 'ecms_' || kind || '_v' || set_version::text) desc, set_version desc, id desc`);
  const out: ChatTemplateOption[] = [];
  for (const kind of CHAT_TEMPLATE_KINDS) {
    const row = approved.find((a) => a.kind === kind);
    const def = WA_TEMPLATE_SET[kind];
    if (row && isUtilityTemplate(def)) out.push({ kind, name: row.name, body: def.body });
  }
  return out;
}

export interface BuiltTemplate {
  kind: WaTemplateKind;
  name: string;
  /** the text as the recipient reads it (wa_messages.body) */
  body: string;
  payload: WaGraphMessage;
}

/** The `contact` message about a student: the Graph payload under the approved name + the rendered body. */
export async function contactTemplate(conn: TenantConn, name: string, studentName: string): Promise<BuiltTemplate> {
  const def = WA_TEMPLATE_SET.contact as WaUtilityTemplateDef;
  const center = await loadCenter(conn);
  const params = templateParams('contact', { center: center.nameAr, student: studentName });
  return {
    kind: 'contact', name, body: renderTemplateBody(def, params),
    payload: { type: 'template', template: { ...templateMessage(def, params), name } },
  };
}
