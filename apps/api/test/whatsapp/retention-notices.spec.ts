/**
 * The notices state the retention the purge applies (P; docs/WHATSAPP.md §6 and §9, docs/PORTAL.md §11):
 *  - WHATSAPP_PROCESSOR_NOTICE v1 names every period of whatsapp/retention.ts (12 months, 30 days, 7 days) in both
 *    languages, paragraph for paragraph, with `{{center}}` the only placeholder and the glossary's terms;
 *  - the portal notices v2 change ONLY the code-delivery paragraph of the published v1 (kept word for word): the center's
 *    own number or the platform's messaging service; every other paragraph is v1's, so the retention they state is
 *    unchanged.
 */
import { describe, expect, it } from 'vitest';
import {
  PORTAL_PRIVACY_NOTICE, PORTAL_PRIVACY_NOTICE_V1, PORTAL_PROCESSOR_NOTICE, PORTAL_PROCESSOR_NOTICE_V1, WHATSAPP_PROCESSOR_NOTICE,
  renderWhatsappNotice,
} from '@ecms/shared';
import { WA_RETENTION } from '../../src/whatsapp/retention.js';

const W = WHATSAPP_PROCESSOR_NOTICE;
/** Words the style guide never allows in these texts (docs/ARABIC-STYLE.md: rule 1 and the glossary's «Avoid»). */
const NEVER = ['الموبايل', 'الجوال', 'السنتر', 'اللينك', 'الشات', 'الإنبوكس', 'واتساب بيزنس', 'التوكن', 'السيكرت', 'الويب هوك', 'البكت', 'مش ', 'عشان', 'دلوقتي', 'اللي ', 'هيتم', 'بيتم'];

describe('the WhatsApp processor notice states the retention', () => {
  it('v1: both languages paragraph for paragraph, {{center}} only, inserted verbatim', () => {
    expect(W.version).toBe(1);
    expect(W.body.ar.length).toBe(W.body.en.length);
    expect(W.body.ar.length).toBeGreaterThanOrEqual(8);
    for (const p of [...W.body.ar, ...W.body.en]) for (const m of p.matchAll(/\{\{(\w+)\}\}/g)) expect(m[1]).toBe('center');
    expect(renderWhatsappNotice(W, 'ar', '$& مركز').join('\n')).toContain('$& مركز');
  });

  it('every period of the purge, in Arabic and English', () => {
    const ar = W.body.ar.join('\n');
    const en = W.body.en.join('\n');
    expect(WA_RETENTION.chatMonths).toBe(12);
    expect(ar).toContain(`${WA_RETENTION.chatMonths} شهرًا من آخر رسالة`);
    expect(en).toContain(`${WA_RETENTION.chatMonths} months after its last message`);
    expect(ar).toContain(`سجلات قائمة الإرسال بعد ${WA_RETENTION.outboxDays} يومًا`);
    expect(en).toContain(`Sending-queue records are deleted after ${WA_RETENTION.outboxDays} days`);
    expect(ar).toContain(`الإشعارات الواردة من Meta بعد ${WA_RETENTION.webhookEventDays} أيام`);
    expect(en).toContain(`notifications received from Meta after ${WA_RETENTION.webhookEventDays} days`);
    expect(ar).toContain(`سجلات إرسال رموز التحقق بعد ${WA_RETENTION.otpSendDays} أيام`);
    expect(en).toContain(`verification codes after ${WA_RETENTION.otpSendDays} days`);
    // the center's own records are never purged by time; backups age out
    expect(ar).toContain('الأرقام التي طلبت إيقاف الرسائل');
    expect(ar).toContain('خلال 12 شهرًا على الأكثر');
  });

  it('the plan\'s points: Meta is the center\'s own provider, private files, no teacher, consent / opt-out / minors, codes, requests', () => {
    const ar = W.body.ar.join('\n');
    for (const s of ['يتعاقد المركز مع Meta مباشرةً', 'ولا تُعد معالِجًا فرعيًا تتعاقد معه المنصة', 'مساحة تخزين خاصة', 'ولا يطّلع عليها المدرسون',
      'وافقوا على تلقي رسائله', '«إيقاف» أو STOP', 'دون 18 عامًا', 'رموز التحقق للدخول إلى البوابة', '«حذف المحادثة»', '«إيقاف الرسائل لهذا الرقم»',
      'رمز الوصول والمفتاح السري للتطبيق مشفّرين', 'ملحق معالجة البيانات']) {
      expect(ar, s).toContain(s);
    }
    const all = [W.title.ar, ...W.body.ar].join(' ');
    expect(all).toContain('رقم المحمول');
    for (const w of NEVER) expect(all, w).not.toContain(w);
  });
});

describe('the portal notices v2: only the code-delivery wording changes', () => {
  for (const [name, v1, v2] of [['privacy', PORTAL_PRIVACY_NOTICE_V1, PORTAL_PRIVACY_NOTICE], ['processor', PORTAL_PROCESSOR_NOTICE_V1, PORTAL_PROCESSOR_NOTICE]] as const) {
    it(`${name}: v1 kept, v2 = v1 but the 4th paragraph`, () => {
      expect([v1.version, v2.version]).toEqual([1, 2]);
      expect(v2.title).toEqual(v1.title);
      expect(v2.body.length).toBe(v1.body.length);
      const changed = v2.body.map((p, i) => (p.ar === v1.body[i]!.ar && p.en === v1.body[i]!.en ? null : i)).filter((i) => i !== null);
      expect(changed).toEqual([3]);
      const p = v2.body[3]!;
      expect(p.ar).toContain('من رقم المركز');
      expect(p.ar).toContain('خدمة');
      expect(p.ar).toContain('التي تستخدمها المنصة');
      expect(p.en).toContain('center’s own number');
      expect(p.en).toContain('the messaging service the platform uses');
      for (const w of NEVER) expect(p.ar, w).not.toContain(w);
      for (const m of `${p.ar} ${p.en}`.matchAll(/\{\{(\w+)\}\}/g)) expect(m[1]).toBe('center');
    });
  }

  it('the privacy notice v2 says the code may come from the center\'s number', () => {
    expect(PORTAL_PRIVACY_NOTICE.body[3]!.ar).toContain('ويصلك رمز التحقق عبر واتساب من رقم المركز أو من خدمة الرسائل التي تستخدمها المنصة');
    // v1's published wording, unchanged
    expect(PORTAL_PRIVACY_NOTICE_V1.body[3]!.ar).toContain('ويصلك رمز التحقق عبر واتساب، أو برسالة نصية إذا أتاح المركز ذلك.');
  });
});
