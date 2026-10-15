/**
 * Phase 4 adversarial review (saas-p4-review) — R3: a center's name is text, never a replacement pattern.
 *
 * The privacy / processor notices (renderPortalNotice) and the login link's WhatsApp message filled `{{center}}` with
 * String.prototype.replace / replaceAll and a STRING replacement, so `$&`, `$'`, `` $` `` and `$$` in the center's name
 * were interpreted: «مركز $' للتدريب» pasted the rest of the paragraph into the notice a guardian accepts (and the
 * processor notice its owner accepts), and a name holding `{{url}}` took the link's place in the message — the line
 * meant for the link then read «{{url}}». Both now insert the name and the URL verbatim.
 */
import { describe, expect, it } from 'vitest';
import { PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, renderPortalNotice } from '@ecms/shared';
import { portalLinkMessage } from '../../../src/portal/auth/portal-staff.service.js';

const NAMES = ["مركز $' للتدريب", 'Center $& $$ $` end', 'الأمل {{url}} {{center}}'];

describe('R3 the center\'s name is inserted verbatim', () => {
  it('in the privacy and the processor notices, both languages', () => {
    for (const notice of [PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE]) {
      for (const lang of ['ar', 'en'] as const) {
        for (const name of NAMES) {
          const out = renderPortalNotice(notice, lang, name);
          const expected = notice.body.map((p) => (p[lang] || p.ar).split('{{center}}').join(name));
          expect(out).toEqual(expected);
        }
      }
    }
  });

  it('in the login link\'s WhatsApp message: the name as typed, the link on its own line', () => {
    const url = 'https://amal.ecms.tadreb.live/portal/login#t=' + 'A'.repeat(43);
    for (const lang of ['ar', 'en'] as const) {
      for (const name of NAMES) {
        const m = portalLinkMessage(lang, name, url);
        expect(m).toContain(name);
        expect(m.split('\n')[1]).toBe(url);
      }
    }
  });
});
