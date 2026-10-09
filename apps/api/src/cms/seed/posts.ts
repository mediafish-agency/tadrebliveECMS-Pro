/**
 * The help center and the blog as seeded (`cms_categories` + published `cms_posts`): the 11 help articles in 7
 * categories (docs/design/copy/help/README.md) and the 3 launch posts in 2 categories (blog-help-chrome.md), with their
 * SEO by the deck's rule (docs/design/copy/seo.py): the title part is the post's `seoTitle` when it has one (a title
 * too long for « | ECMS Pro», which the renderer appends, or one that names the brand), otherwise its title; the
 * description is the excerpt.
 */
import type { CmsPostKind, L, SiteSeo } from '@ecms/shared';
import { BLOG_POSTS } from './content/blog.js';
import { HELP_ARTICLES } from './content/help.js';
import { l, noText } from './kit.js';
import type { SeedArticle, SeedCategory } from './types.js';

export const SEED_CATEGORIES: SeedCategory[] = [
  { kind: 'help', slug: 'getting-started', sort: 1, icon: 'rocket', name: l('البدء', 'Getting started'),
    description: l('إنشاء حسابك، وتجهيز بيانات المركز، واستيراد الطلاب.', 'Creating your account, setting up your center’s data and importing students.') },
  { kind: 'help', slug: 'attendance', sort: 2, icon: 'clipboard-check', name: l('الحضور', 'Attendance'),
    description: l('كشف الحصة، وجهاز الحضور الذاتي، وبطاقات الطلاب.', 'The session register, the self check-in device and student cards.') },
  { kind: 'help', slug: 'reception', sort: 3, icon: 'scan-line', name: l('الاستقبال والتحصيل', 'Front desk and payments'),
    description: l('شاشة الاستقبال، والطابعة الحرارية، وقارئ الرموز، والإيصالات.', 'The reception screen, the thermal printer, the scanner and receipts.') },
  { kind: 'help', slug: 'payments', sort: 4, icon: 'banknote', name: l('المدفوعات', 'Payments'),
    description: l('خطط الدفع، والمستحقات، والرصيد، والاسترداد.', 'Payment plans, dues, credit and refunds.') },
  { kind: 'help', slug: 'marks', sort: 5, icon: 'graduation-cap', name: l('الدرجات والنتائج', 'Marks and results'),
    description: l('التسميع والواجب، والاختبارات، ورابط النتائج.', 'Recitation and homework, exams and the results link.') },
  { kind: 'help', slug: 'messages', sort: 6, icon: 'message-circle', name: l('رسائل أولياء الأمور', 'Messages to parents'),
    description: l('رسائل واتساب لأولياء الأمور ونصوصها.', 'WhatsApp messages to parents and their text.') },
  { kind: 'help', slug: 'admin', sort: 7, icon: 'shield-check', name: l('الإدارة', 'Administration'),
    description: l('المستخدمون والأدوار والصلاحيات، وربط المنصة التعليمية.', 'Users, roles and permissions, and the learning platform.') },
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
}

/**
 * Newest first, as the site lists them: the launch post (featured) then the guides; the help articles in category
 * order, «إنشاء حسابك وتجهيز مركزك» featured («البداية من هنا»). seed.ts staggers `published_at` in this order.
 */
export const SEED_POSTS: SeedPost[] = [
  ...BLOG_POSTS.map((p, i): SeedPost => ({
    kind: 'blog', slug: p.slug, category: p.category, title: p.title, excerpt: p.excerpt, body: p.body, author: p.author, tags: [...p.tags],
    seo: postSeo(p), featured: i === 0,
  })),
  ...HELP_ARTICLES.map((a, i): SeedPost => ({
    kind: 'help', slug: a.slug, category: a.category, title: a.title, excerpt: a.excerpt, body: a.body, author: null, tags: [],
    seo: postSeo(a), featured: i === 0,
  })),
];
