/**
 * The legal pages (`/legal/{terms,privacy,refund,cookies}`, docs/SAAS-DESIGN.md §5.1; Fawry onboarding needs them).
 * DRAFTS for review by a lawyer licensed in Egypt (docs/design/copy/legal/*.md): each opens with a visible
 * draft notice, the bracketed fields «[…]» are the owner's to complete, and the page is `noindex` so search engines
 * never list a draft. They are published all the same: the signup consents and the footer link to them. After the
 * review, remove the notice, fill the fields, clear «noindex» and publish: the version is `legal_version` (recorded
 * with the signup consents), the effective date is the published version's `published_at`; ecms-site prints both above
 * the text.
 */
import type { L, SitePageDoc } from '@ecms/shared';
import { LEGAL_TEXTS } from '../content/legal.js';
import { ALL_GATES, NO_GATES, legalTextFor } from '../gates.js';
import { l, md, noText, pageHero, section, seo } from '../kit.js';
import type { SeedLegalText, SeedPage } from '../types.js';

/**
 * The version a seeded legal page starts at (docs/design/copy/legal/*.md «الإصدار: 1.0»); a text with its own `version`
 * (R5: the privacy and cookie policies, 2.0) has that one. A new version reaches production through cms-sync (the page's
 * `legal_version`; the effective date is the version's `published_at`), and new signups record it.
 */
export const SEED_LEGAL_VERSION = '1.0';

/** A warning callout (site/richtext.ts CALLOUT_RE) above the text until the lawyer's review. */
export const LEGAL_DRAFT_NOTE: L = l(
  md('> [!warning]', '> **مسودة — تحتاج إلى مراجعة قانونية**'),
  md('> [!warning]', '> **DRAFT — requires legal review.**'),
);

interface LegalCopy {
  key: SeedLegalText['key'];
  title: [string, string];
  seo: [string, string, string, string];
  order: number;
}

const LEGAL: LegalCopy[] = [
  {
    key: 'terms', order: 30, title: ['الشروط والأحكام', 'Terms of service'],
    seo: ['الشروط والأحكام', 'شروط استخدام ECMS Pro: الحساب والفترة التجريبية واشتراك المركز والدفع وبيانات المركز ومسؤوليات الطرفين.',
      'Terms of service', 'The terms for using ECMS Pro: accounts, the free trial, subscriptions and payment, center data and each party’s responsibilities.'],
  },
  {
    key: 'privacy', order: 31, title: ['سياسة الخصوصية', 'Privacy policy'],
    seo: ['سياسة الخصوصية', 'كيف نجمع البيانات الشخصية ونستخدمها ونحميها، ومدة الاحتفاظ بها، وحقوقك وفق قانون حماية البيانات الشخصية المصري.',
      'Privacy policy', 'How we collect, use and protect personal data, how long we keep it, and your rights under Egypt’s Personal Data Protection Law.'],
  },
  {
    key: 'refund', order: 32, title: ['سياسة الاسترداد', 'Refund policy'],
    seo: ['سياسة الاسترداد', 'متى يحق لك استرداد ما دفعته في اشتراك المركز، وكيف تطلبه، وكيف يُرد المبلغ.',
      'Refund policy', 'When you can get back what you paid for your center’s subscription, how to ask for it and how the money is returned.'],
  },
  {
    key: 'cookies', order: 33, title: ['سياسة ملفات تعريف الارتباط', 'Cookie policy'],
    seo: ['سياسة ملفات تعريف الارتباط', 'ملفات تعريف الارتباط التي نستخدمها في موقع ECMS Pro، والغرض منها، ومدة بقائها، وكيف تغيّر اختيارك.',
      'Cookie policy', 'The cookies used on the ECMS Pro website, what they are for, how long they last and how to change your choice.'],
  },
];

/** The rich text of a legal page: the draft notice, then the text. */
export const legalBody = (text: L): L => ({ ar: `${LEGAL_DRAFT_NOTE.ar}\n\n${text.ar}`, en: `${LEGAL_DRAFT_NOTE.en}\n\n${text.en}` });

function legalPage(c: LegalCopy): SeedPage {
  const text = LEGAL_TEXTS.find((t) => t.key === c.key);
  if (!text) throw new Error(`cms seed: no legal text '${c.key}'`);
  const title = l(...c.title);
  const docOf = (body: L): SitePageDoc => ({
    sections: [
      section(`legal${c.key}hero`, 'hero', 'centered', pageHero(title, noText()), { band: 'paper' }),
      section(`legal${c.key}body`, 'rich-text', 'narrow', { body: legalBody(body) }, { band: 'white' }),
    ],
    // a draft stays out of search results until the lawyer's review (see above)
    seo: seo(...c.seo, true),
  });
  // R5 (gates.ts): the text without its gated sections is the page; with them, the page once the gate opens
  const gates = [...new Set((text.gated ?? []).map((g) => g.requires))];
  if (gates.length > 1) throw new Error(`cms seed: legal text '${c.key}' has sections behind more than one gate`);
  return {
    slug: `legal/${c.key}`,
    kind: 'legal',
    title,
    nav: { header: false, footer: true, order: c.order },
    langs: ['ar', 'en'],
    legalVersion: text.version ?? SEED_LEGAL_VERSION,
    doc: docOf(legalTextFor(text, NO_GATES)),
    ...(gates[0] ? {
      gated: { requires: gates[0], doc: docOf(legalTextFor(text, ALL_GATES)), what: `the section${text.gated!.length > 1 ? 's' : ''} ${text.gated!.map((g) => `«${g.heading.en.replace(/^### /, '')}»`).join(', ')}` },
    } : {}),
  };
}

export const LEGAL_PAGES: SeedPage[] = LEGAL.map(legalPage);
