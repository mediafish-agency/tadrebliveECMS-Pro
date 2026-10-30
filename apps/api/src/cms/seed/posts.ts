/**
 * The help center and the blog as seeded (`cms_categories` + published `cms_posts`): the 50 help articles in 13
 * categories (docs/design/copy/help/README.md) and the 24 blog posts in 2 categories (blog-help-chrome.md), with their
 * SEO by the deck's rule (docs/design/copy/seo.py): the title part is the post's `seoTitle` when it has one (a title
 * too long for « | ECMS Pro», which the renderer appends, one that names the brand, or — SEO-D — one that would compete
 * with a feature page's search term), otherwise its title; the description is the excerpt.
 */
import type { CmsPostKind, L, SiteSeo } from '@ecms/shared';
import { BLOG_POSTS } from './content/blog.js';
import { HELP_ARTICLES } from './content/help.js';
import { l, noText } from './kit.js';
import type { SeedMedia } from './media/types.js';
import type { SeedArticle, SeedCategory, SeedGate } from './types.js';

export const SEED_CATEGORIES: SeedCategory[] = [
  { kind: 'help', slug: 'getting-started', sort: 1, icon: 'rocket', name: l('البدء', 'Getting started'),
    description: l('إنشاء حسابك، والصفحة الرئيسية، والبيانات الأساسية، والمجموعات ومواعيدها، وصفحة الطالب، واستيراد بياناتك.',
      'Creating your account, the home page, master data, groups and their schedules, the student page, and importing your data.') },
  { kind: 'help', slug: 'attendance', sort: 2, icon: 'clipboard-check', name: l('الحضور', 'Attendance'),
    description: l('كشف الحصة، وجهاز الحضور الذاتي، وبطاقات الطلاب.', 'The session register, the self check-in device and student cards.') },
  { kind: 'help', slug: 'reception', sort: 3, icon: 'scan-line', name: l('الاستقبال والتحصيل', 'Front desk and payments'),
    description: l('شاشة الاستقبال وتبويباتها، والطابعة الحرارية، وقارئ الرموز، والإيصالات.', 'The reception screen and its tabs, the thermal printer, the scanner and receipts.') },
  // 2026-10-29: «الكتب والمذكرات» gets its own category after the reception's; help 35 moved here from `reception` (cms-sync
  // writes the 301 from /help/reception/books-and-handouts: cms/links.ts movePost), with the new 36–38
  { kind: 'help', slug: 'books', sort: 4, icon: 'book', name: l('الكتب والمذكرات', 'Books and handouts'),
    description: l('الأصناف ورموزها الشريطية وملصقاتها، واستلام البضاعة والجرد والتقارير، والبيع والنسخ المجانية في شاشة الاستقبال، والطلبات والمرتجعات.',
      'Items, their barcodes and labels, receiving goods, stock counts and reports, sales and free copies at the reception, orders and returns.') },
  { kind: 'help', slug: 'payments', sort: 5, icon: 'banknote', name: l('المدفوعات', 'Payments'),
    description: l('خطط الدفع، والمستحقات، والرصيد، والاسترداد.', 'Payment plans, dues, credit and refunds.') },
  { kind: 'help', slug: 'marks', sort: 6, icon: 'graduation-cap', name: l('الدرجات والنتائج', 'Marks and results'),
    description: l('التسميع والواجب، والاختبارات، ورابط النتائج.', 'Recitation and homework, exams and the results link.') },
  { kind: 'help', slug: 'messages', sort: 7, icon: 'message-circle', name: l('رسائل أولياء الأمور', 'Messages to parents'),
    description: l('رسائل واتساب لأولياء الأمور، وربط رقم المركز على واتساب للأعمال، ومحادثات واتساب.',
      'WhatsApp messages to parents, connecting the center’s WhatsApp Business number, and WhatsApp chats.') },
  { kind: 'help', slug: 'website', sort: 8, icon: 'globe', name: l('موقع المركز', 'Center website'),
    description: l('إنشاء موقع المركز وتصميمه ونشره، وطلبات الالتحاق، ورابط المركز ونطاقه الخاص.',
      'Building, designing and publishing your center’s website, its inquiries, and the center’s address and custom domain.') },
  { kind: 'help', slug: 'portal', sort: 9, icon: 'smartphone', name: l('بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'),
    description: l('تفعيل البوابة، ومن يدخلها، وما يظهر فيها، وروابط الدخول.', 'Turning the portal on, who signs in, what it shows and login links.') },
  // Phase 11 (W2): «التعلّم» gets its own category; help 21, 23, 24 and 25 moved here from `portal` (cms-sync writes the
  // 301s from their old paths: cms/links.ts movePost), with 33, the learners' and guardians' guide
  { kind: 'help', slug: 'learning', sort: 10, icon: 'presentation', name: l('التعلّم', 'Learning'),
    description: l('إعداد المقررات والدروس والاختبارات الإلكترونية وتصحيحها، وأدوات كتابة الدروس، ودليل الطلاب وأولياء الأمور.',
      'Building courses, lessons and online quizzes and grading them, the lesson tools, and the guide for students and guardians.') },
  { kind: 'help', slug: 'subscription', sort: 11, icon: 'credit-card', name: l('اشتراك المركز', 'Center subscription'),
    description: l('الدفع عبر فوري، والفواتير، والتجديد، والإلغاء.', 'Paying with Fawry, invoices, renewals and cancelling.') },
  { kind: 'help', slug: 'admin', sort: 12, icon: 'shield-check', name: l('الإدارة', 'Administration'),
    description: l('إعدادات المركز، والمستخدمون والأدوار، والقوائم والتصدير، وإعداداتي وأجهزتي، والإشعارات والإعلانات، وربط المنصة التعليمية، وإعادة تهيئة بيانات المركز.',
      'Center settings, users and roles, lists and exports, my settings and devices, notifications and announcements, the learning platform, and resetting the center’s data.') },
  // ACC-1 (docs/ACCOUNTING.md): «الحسابات» — help 40–45 (cash shifts, the reception's other income and expenses, expenses and
  // their approval, treasuries and transfers, the chart of accounts and journal entries, financial reports)
  { kind: 'help', slug: 'accounting', sort: 13, icon: 'calculator', name: l('الحسابات', 'Accounting'),
    description: l('وردية الصندوق، والإيرادات والمصروفات الأخرى، واعتماد المصروفات، والخزائن والتحويلات، وشجرة الحسابات والقيود، والتقارير المالية.',
      'Cash shifts, other income and expenses, approving expenses, treasuries and transfers, the chart of accounts and journal entries, and financial reports.') },
  { kind: 'blog', slug: 'news', sort: 1, icon: 'megaphone', name: l('أخبار ECMS Pro', 'ECMS Pro news'), description: noText() },
  { kind: 'blog', slug: 'guides', sort: 2, icon: 'book-open', name: l('أدلة عملية', 'Practical guides'), description: noText() },
];

/** A post's SEO title part and description (docs/design/copy/seo.py, «Blog posts and help articles»). */
export const postSeo = (a: Pick<SeedArticle, 'title' | 'excerpt' | 'seoTitle'>): SiteSeo => ({
  title: { ...(a.seoTitle ?? a.title) }, description: { ...a.excerpt }, ogImageMediaId: null, noindex: false,
});

export interface SeedPost {
  kind: CmsPostKind;
  slug: string;
  /** a category slug of the same kind */
  category: string;
  title: L;
  excerpt: L;
  /** Markdown, the draft and the published text alike */
  body: L;
  author: L | null;
  tags: string[];
  seo: SiteSeo;
  featured: boolean;
  /**
   * Phase 7 (P7-E): the manifest key of the post's share image — a help article its category's `og.help.<category>`, a
   * blog post the `og.feat.<slug>` of its subject. `seo.ogImageMediaId` stays null in the static post; seedPostSeo() fills
   * it from the media library (the fresh seed and cms-sync), null when the manifest has no such item.
   */
  ogKey?: string | null;
  /** R5 (gates.ts): held back until this gate opens — the fresh seed leaves it out, cms-sync plans it `held` */
  requires?: SeedGate;
}

/** A seed post's SEO with its share image resolved from the media library (`ogKey`, optional). */
export const seedPostSeo = (p: Pick<SeedPost, 'seo' | 'ogKey'>, media: SeedMedia): SiteSeo =>
  (p.ogKey ? { ...p.seo, ogImageMediaId: media.optional(p.ogKey)?.mediaId ?? null } : p.seo);

/**
 * The blog newest first, as the site lists them: the Phase 6 posts (WhatsApp Business featured, then the center website
 * and the guardian portal), then the launch post and the two launch guides.
 */
const BLOG_ORDER = [
  // SEO-D phase 2 (docs/design/copy/seo-keywords.md §7): the pillar guide, newest and the featured post (the accounting
  // guide was), then its nine cluster guides
  'private-tutoring-center-guide',
  'attendance-register-and-absences', 'student-dues-and-arrears', 'following-up-with-parents', 'from-excel-to-a-center-system',
  'organizing-tutoring-groups', 'books-and-handouts-distribution', 'center-website-on-google', 'online-learning-platform-for-teachers',
  'running-the-center-team',
  // ACC-1: the accounting guides (the center's accounts, then the cash drawer shift)
  'accounting-for-education-centers', 'cash-drawer-shift',
  // Phase 10: the «باقة التعلّم» announcement
  'learning-plan',
  // Phase 7 (P7-E): the search guides
  'choosing-a-center-management-system', 'attendance-with-qr-cards', 'collecting-fees-and-receipts',
  'automatic-whatsapp-messages-to-parents', 'results-link-for-parents',
  'whatsapp-business-for-centers', 'a-website-for-your-center', 'the-guardian-portal', 'ecms-pro-launch', 'front-desk-without-queues',
  'a-message-after-every-session',
];
const blogRank = (slug: string): number => {
  const i = BLOG_ORDER.indexOf(slug);
  if (i < 0) throw new Error(`cms seed: blog post '${slug}' has no place in BLOG_ORDER`);
  return i;
};

/**
 * Newest first, as the site lists them (BLOG_ORDER, the first featured); the help articles in deck order, «إنشاء حسابك
 * وتجهيز مركزك» featured («البداية من هنا»). seed.ts staggers `published_at` in this order.
 */
/** Phase 7 (P7-E): each blog post's share image — the feature page picture of its subject (none: the site's default). */
const BLOG_OG: Readonly<Record<string, string>> = {
  // SEO-D phase 2: the share image of each guide's subject page (the pillar: the dashboard's, the center's day at a glance)
  'private-tutoring-center-guide': 'og.feat.dashboard',
  'attendance-register-and-absences': 'og.feat.attendance',
  'student-dues-and-arrears': 'og.feat.payments',
  'following-up-with-parents': 'og.feat.reminders',
  'from-excel-to-a-center-system': 'og.feat.import-export',
  'organizing-tutoring-groups': 'og.feat.groups-schedules',
  'books-and-handouts-distribution': 'og.feat.books',
  'center-website-on-google': 'og.feat.center-website',
  'online-learning-platform-for-teachers': 'og.feat.learning',
  'running-the-center-team': 'og.feat.roles',
  // ACC-1: the accounting guides — the share image of /features/accounting
  'accounting-for-education-centers': 'og.feat.accounting',
  'cash-drawer-shift': 'og.feat.accounting',
  // Phase 10: «باقة التعلّم» — the share image of /features/learning
  'learning-plan': 'og.feat.learning',
  'whatsapp-business-for-centers': 'og.feat.whatsapp-business',
  'a-website-for-your-center': 'og.feat.center-website',
  'the-guardian-portal': 'og.feat.portal',
  'front-desk-without-queues': 'og.feat.reception',
  'a-message-after-every-session': 'og.feat.marks',
  'attendance-with-qr-cards': 'og.feat.attendance',
  'collecting-fees-and-receipts': 'og.feat.payments',
  'automatic-whatsapp-messages-to-parents': 'og.feat.reminders',
  'results-link-for-parents': 'og.feat.marks',
};

export const SEED_POSTS: SeedPost[] = [
  ...[...BLOG_POSTS].sort((a, b) => blogRank(a.slug) - blogRank(b.slug)).map((p, i): SeedPost => ({
    kind: 'blog', slug: p.slug, category: p.category, title: p.title, excerpt: p.excerpt, body: p.body, author: p.author, tags: [...p.tags],
    seo: postSeo(p), featured: i === 0, ogKey: BLOG_OG[p.slug] ?? null,
  })),
  ...HELP_ARTICLES.map((a, i): SeedPost => ({
    kind: 'help', slug: a.slug, category: a.category, title: a.title, excerpt: a.excerpt, body: a.body, author: null, tags: [],
    seo: postSeo(a), featured: i === 0, ogKey: `og.help.${a.category}`, ...(a.requires ? { requires: a.requires } : {}),
  })),
];
