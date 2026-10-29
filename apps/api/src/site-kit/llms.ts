/**
 * `/llms.txt` of the platform host (SEO-A; the llmstxt.org format): a plain Markdown map of the site for AI assistants,
 * GENERATED from the published content — never a hand-written copy that could drift:
 *  - the product line: the home page's SEO title and description (each language);
 *  - «المزايا / Features»: every indexable feature page, its title, its SEO description and both language URLs;
 *  - «الأسعار / Pricing»: the pricing page and the public plans with their active prices (VAT included, as /pricing);
 *  - «مركز المساعدة / Help»: the help categories and their articles;
 *  - «Optional»: the blog posts, the contact and demo pages.
 * Only what the sitemap lists is named (the same rules: offered, complete, not noindex). English first when a page has
 * it (assistants answer in any language), the Arabic URL beside it. Pure, like the rest of site-kit; ecms-site caches it
 * per epoch, like the sitemap.
 */
import { type L, type Lang, type SaasPlansResponse } from '@ecms/shared';
import { postOffered } from './blocks/data.js';
import { sitePagePath } from './paths.js';
import { pageComplete } from './seo.js';
import type { SiteCategoryView, SitePageView, SitePostView } from './types.js';
import { langPath } from './url.js';

export interface LlmsInput {
  origin: string;
  /** the brand's product name («ECMS Pro») */
  product: string;
  pages: readonly SitePageView[];
  posts: { blog: readonly SitePostView[]; help: readonly SitePostView[]; categories: readonly SiteCategoryView[] };
  plans: SaasPlansResponse;
}

/** A Markdown link text: no brackets or line breaks inside. */
const md = (s: string): string => s.replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const one = (v: L | null | undefined, lang: Lang): string => md(v?.[lang] ?? '');

const PERIOD: Record<string, L> = { month: { ar: 'شهريًا', en: 'per month' }, year: { ar: 'سنويًا', en: 'per year' } };

export function llmsTxt(input: LlmsInput): string {
  const { origin } = input;
  const offered = (p: SitePageView, lang: Lang) => !p.doc.seo.noindex && p.langs.includes(lang) && pageComplete(p.doc, p.title, lang) && !!sitePagePath(p, lang);
  const url = (path: string) => origin + path;
  /** `[EN title](EN url) · [AR title](AR url)` for what exists, English first. */
  const links = (paths: Partial<Record<Lang, string>>, titles: Partial<Record<Lang, string>>): string =>
    (['en', 'ar'] as const).filter((l) => paths[l] && titles[l]).map((l) => `[${titles[l]}](${url(paths[l]!)})`).join(' · ');
  const pageLine = (p: SitePageView): string | null => {
    const paths: Partial<Record<Lang, string>> = {};
    const titles: Partial<Record<Lang, string>> = {};
    for (const l of ['ar', 'en'] as const) {
      if (!offered(p, l)) continue;
      paths[l] = sitePagePath(p, l)!;
      titles[l] = one(p.title, l);
    }
    if (!paths.ar && !paths.en) return null;
    const desc = one(p.doc.seo.description, paths.en ? 'en' : 'ar');
    return `- ${links(paths, titles)}${desc ? `: ${desc}` : ''}`;
  };

  const home = input.pages.find((p) => p.kind === 'home');
  const lines: string[] = [`# ${md(input.product)}`, ''];
  // the home page's own SEO title and description: the product in one line per language
  const summary = (['en', 'ar'] as const).flatMap((l) => {
    if (!home || !offered(home, l)) return [];
    const t = one(home.doc.seo.title, l);
    const d = one(home.doc.seo.description, l);
    return t || d ? [`> ${[t, d].filter(Boolean).join(': ')}`] : [];
  });
  if (summary.length) lines.push(...summary, '');
  if (home) lines.push(`Languages: Arabic (the default) at ${url(langPath('/', 'ar'))}, English at ${url(langPath('/', 'en'))}.`, '');

  const features = input.pages.filter((p) => p.kind === 'feature').map(pageLine).filter((x): x is string => !!x);
  const hub = input.pages.find((p) => p.kind === 'features');
  if (features.length || hub) {
    lines.push('## Features · المزايا', '');
    const h = hub ? pageLine(hub) : null;
    if (h) lines.push(h);
    lines.push(...features, '');
  }

  const pricing = input.pages.find((p) => p.kind === 'pricing');
  const priced = input.plans.plans.filter((p) => p.prices.length);
  if (pricing || priced.length) {
    lines.push('## Pricing · الأسعار', '');
    const pl = pricing ? pageLine(pricing) : null;
    if (pl) lines.push(pl);
    for (const plan of input.plans.plans) {
      const name = one(plan.name, 'en') || one(plan.name, 'ar') || plan.code;
      const prices = plan.prices.map((x) => `${x.amountGross.toFixed(2).replace(/\.00$/, '')} ${x.currency} ${PERIOD[x.period]?.en ?? x.period}`).join(', ');
      const tagline = one(plan.tagline, 'en') || one(plan.tagline, 'ar');
      lines.push(`- ${name}${one(plan.name, 'ar') ? ` (${one(plan.name, 'ar')})` : ''}: ${prices || 'contact us for the price'}${prices ? ' (VAT included)' : ''}${plan.trialDays ? `; a ${plan.trialDays}-day free trial` : ''}${tagline ? `. ${tagline}` : ''}`);
    }
    lines.push('');
  }

  const help = input.posts.help;
  const cats = input.posts.categories.filter((c) => c.kind === 'help');
  const helpLines: string[] = [];
  for (const c of cats) {
    const articles = help.filter((p) => p.categoryId === c.id && !p.seo?.noindex);
    const catPaths: Partial<Record<Lang, string>> = {};
    const catTitles: Partial<Record<Lang, string>> = {};
    for (const l of ['ar', 'en'] as const) {
      if (one(c.name, l) && articles.some((p) => postOffered(p, l))) { catPaths[l] = langPath(`/help/${c.slug}`, l); catTitles[l] = one(c.name, l); }
    }
    if (!catPaths.ar && !catPaths.en) continue;
    helpLines.push(`- ${links(catPaths, catTitles)}`);
    for (const p of articles) {
      const paths: Partial<Record<Lang, string>> = {};
      const titles: Partial<Record<Lang, string>> = {};
      for (const l of ['ar', 'en'] as const) if (postOffered(p, l)) { paths[l] = langPath(`/help/${c.slug}/${p.slug}`, l); titles[l] = one(p.title, l); }
      if (!paths.ar && !paths.en) continue;
      const desc = one(p.excerpt, paths.en ? 'en' : 'ar');
      helpLines.push(`  - ${links(paths, titles)}${desc ? `: ${desc}` : ''}`);
    }
  }
  if (helpLines.length) lines.push('## Help center · مركز المساعدة', '', `- [Help center](${url('/en/help')}) · [مركز المساعدة](${url('/help')})`, ...helpLines, '');

  const optional: string[] = [];
  for (const p of input.posts.blog) {
    if (p.seo?.noindex) continue;
    const paths: Partial<Record<Lang, string>> = {};
    const titles: Partial<Record<Lang, string>> = {};
    for (const l of ['ar', 'en'] as const) if (postOffered(p, l)) { paths[l] = langPath(`/blog/${p.slug}`, l); titles[l] = one(p.title, l); }
    if (paths.ar || paths.en) optional.push(`- ${links(paths, titles)}`);
  }
  for (const kind of ['contact', 'demo', 'about'] as const) {
    const p = input.pages.find((x) => x.kind === kind);
    const line = p ? pageLine(p) : null;
    if (line) optional.push(line);
  }
  if (optional.length) lines.push('## Optional', '', ...optional, '');
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
