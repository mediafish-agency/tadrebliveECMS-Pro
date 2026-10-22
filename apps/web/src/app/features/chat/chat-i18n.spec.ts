/**
 * W2 (Phase 5) texts: the `chat` scope — Arabic and English hold the same keys, none empty; every key the inbox's code
 * and templates name exists (and the dynamic ones: filters, kinds, statuses, sources, template kinds, numbers' «via»);
 * the Phase 5 glossary of docs/ARABIC-STYLE.md (Egyptian MSA; the terms used, the ones to avoid never); the shared
 * strings the brief fixes, word for word.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHAT_FILTERS, WA_MESSAGE_KINDS, WA_TEMPLATE_KINDS } from '@ecms/shared';
import { TICK_ICON } from '@ecms/client/chat/chat.model';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n');
const load = (scope: string, lang: string) => JSON.parse(readFileSync(join(I18N, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (o: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

const FILES = readdirSync(HERE).filter((f: string) => /\.(ts|html)$/.test(f) && !f.endsWith('.spec.ts') && !f.endsWith('.testing.ts')).map((f: string) => join(HERE, f));

/** Every literal 'chat.<key>' of the inbox's code and templates (a prefix ending in «.» is a dynamic key: listed below). */
function usedKeys(): Set<string> {
  const out = new Set<string>();
  for (const f of FILES) for (const m of readFileSync(f, 'utf8').matchAll(/['`]chat\.([a-zA-Z0-9_.-]+)['`]/g)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  return out;
}

describe('the chat i18n scope', () => {
  const ar = load('chat', 'ar');
  const en = load('chat', 'en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every key the inbox names exists, and every dynamic one', () => {
    const have = new Set(keys(ar));
    const dynamic = [
      ...CHAT_FILTERS.map((f) => `filters.${f}`),
      ...CHAT_FILTERS.map((f) => `list.emptyHint.${f}`),
      ...WA_MESSAGE_KINDS.map((k) => `msg.kind.${k}`),
      ...Object.keys(TICK_ICON).map((t) => `msg.status.${t}`),
      ...['reminder', 'auto', 'portal_link', 'system'].map((s) => `msg.source.${s}`),
      ...['pending', 'failed', 'too_large', 'blocked'].map((s) => `msg.media.${s}`),
      ...WA_TEMPLATE_KINDS.map((k) => `templates.kind.${k}`),
      ...['guardian', 'student', 'whatsapp', 'contact'].flatMap((v) => [`via.${v}`, `viaLong.${v}`]),
      'msg.size.kb', 'msg.size.mb',
    ];
    const missing = [...usedKeys(), ...dynamic].filter((k) => !have.has(k));
    expect(missing).toEqual([]);
  });

  it('the inbox\'s fixed strings, word for word (docs/PHASE5-PLAN.md, the brief)', () => {
    expect(get(ar, 'title')).toBe('محادثات واتساب');
    expect([...CHAT_FILTERS].map((f) => get(ar, `filters.${f}`))).toEqual(['الكل', 'غير المقروءة', 'المسندة إليّ', 'غير المسندة', 'المغلقة']);
    expect(get(ar, 'msg.status.sent')).toBe('تم الإرسال');
    expect(get(ar, 'msg.status.delivered')).toBe('تم التسليم');
    expect(get(ar, 'msg.status.read')).toBe('تمت القراءة');
    expect(get(ar, 'msg.status.skipped')).toBe('لم يُرسل (تم إلغاؤه تلقائيًا)');
    expect(get(ar, 'msg.resend')).toBe('إعادة الإرسال');
    expect(get(ar, 'msg.unsupported')).toBe('رسالة من نوع غير مدعوم');
    expect(get(ar, 'composer.windowOpen')).toBe('نافذة الرد مفتوحة حتى {{time}}');
    expect(get(ar, 'composer.windowClosed')).toBe('انتهت نافذة الرد (24 ساعة). يمكنك إرسال قالب معتمد فقط.');
    expect(get(ar, 'composer.pickTemplate')).toBe('اختيار قالب');
    expect(get(ar, 'composer.tooLarge')).toBe('الملف أكبر من الحد المسموح به ({{mb}} ميجابايت)');
    expect(get(ar, 'context.assignTo')).toBe('إسناد إلى');
    expect(get(ar, 'context.closeConversation')).toBe('إغلاق المحادثة');
    expect(get(ar, 'context.reopen')).toBe('إعادة فتح المحادثة');
    expect(get(ar, 'context.optOut')).toBe('إيقاف الرسائل لهذا الرقم');
    expect(get(ar, 'context.optIn')).toBe('السماح بالرسائل مرة أخرى');
    expect(get(ar, 'context.delete')).toBe('حذف المحادثة');
    expect(get(ar, 'context.deleteConfirm')).toBe('هل تريد حذف هذه المحادثة نهائيًا؟');
    expect(get(ar, 'context.openStudent')).toBe('فتح ملف الطالب');
    expect(get(ar, 'context.unknown')).toBe('رقم غير مسجّل لدى المركز');
    expect(get(ar, 'new')).toBe('محادثة جديدة');
    expect(get(ar, 'list.empty')).toBe('لا توجد محادثات');
  });

  it('the Phase 5 glossary (docs/ARABIC-STYLE.md): the terms used, the ones to avoid never', () => {
    const text = JSON.stringify(ar);
    for (const term of ['محادثات واتساب', 'المحادثة', 'نافذة الرد', 'قالب', 'إسناد', 'إلغاء الإسناد', 'تعذّر الإرسال', 'قيد الإرسال', 'ولي الأمر', 'رقم محمول', 'ميجابايت']) {
      expect(text, term).toContain(term);
    }
    for (const avoid of ['الشات', 'الإنبوكس', 'الدردشة', 'التمبلت', 'بلوك', 'حظر', 'الجوال', 'الموبايل', 'السنتر', 'لينك', 'ميجا ', 'مش ', ' ده ', 'اللي', 'عشان', 'اتبعتت', 'اتقرت']) {
      expect(text, avoid).not.toContain(avoid);
    }
  });

  it('confirmations are questions; buttons are verbal nouns', () => {
    for (const k of ['context.deleteConfirm', 'context.optOutConfirm', 'context.optInConfirm']) expect(String(get(ar, k)), k).toMatch(/^هل .+؟$/);
    for (const k of ['composer.send', 'context.delete', 'start.send', 'templates.send', 'msg.resend']) expect(String(get(ar, k)), k).not.toMatch(/^(أرسل|احذف|ابدأ)/);
  });
});
