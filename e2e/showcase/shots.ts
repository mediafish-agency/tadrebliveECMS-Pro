/**
 * THE SHOT LIST — the contract between the showcase pipeline (P7-D) and the content (P7-E). docs/SHOWCASE.md explains
 * how to run it and how to add a shot.
 *
 * Every shot is one screen of the real app on the seeded center «مركز النور التعليمي» (scripts/showcase/seed.ts),
 * captured in each of its `views` by e2e/showcase/shots.spec.ts. Its media key (apps/api/src/cms/seed/media/manifest.ts,
 * docs/PHASE7-PLAN.md §C.5) is `<key>.<desk|phone>.<ar|en>`, e.g. `feat.attendance.sheet.desk.ar`; an `og.*` shot is
 * captured once (ar-desk, 1200 × 630 CSS px) and keeps its key as it is (`og.default`).
 *
 *   feat.<feature page slug>.<screen>   the feature pages (cms/seed/pages/features.ts slugs), plus feat.dashboard and
 *                                       feat.subscription                                    (shots/features.ts)
 *   help.<article slug>.step<n>         the numbered steps of the «how to set up …» articles: 01–16 (cms/seed/content/
 *                                       help.ts slugs) and the new 17–20 (groups-and-schedules, notifications,
 *                                       dashboard, center-settings)                          (shots/help-*.ts)
 *   og.<name>                           wide Open Graph pictures (1200 × 630)                 (shots/og.ts)
 *   feat.learning.*, feat.subscription.* Phase 10: «التعلّم» and the two plans               (shots/learning.ts)
 *   feat.books.*, help.books-*.step<n>  «الكتب والمذكرات» (2026-10-29), og.*.books          (shots/books.ts)
 *   feat.accounting.*, help 40–45's steps, blog.<slug>.cover, feat.reception.camera*  «الحسابات» and «مسح بالكاميرا»
 *                                       (2026-10-29), og.*.accounting                       (shots/accounting.ts)
 *   feat.accounting.{vendors,vendor-bill,…}, help 46–48 and 50's steps  ACC-2 (2026-10-30)   (shots/accounting-acc2.ts)
 *   blog.<slug>.cover                   SEO-D phase 2: the covers of the blog posts 15–24     (shots/blog.ts)
 *
 * A shot (lib/shot-kit.ts): who looks (`role`), where (`host` + `path`), what to do first (`prepare`), what to wait for
 * (`wait`), what to keep (`crop`: the viewport, the full page or one element), what to point at (`highlights`: a red
 * ring with the step's number), what to hide (`hide`), and the alt text in both languages (Egyptian MSA,
 * docs/ARABIC-STYLE.md).
 */
import type { Shot } from './lib/shot-kit.js';
import { ACCOUNTING_SHOTS } from './shots/accounting.js';
import { ACC2_SHOTS } from './shots/accounting-acc2.js';
import { BLOG_SHOTS } from './shots/blog.js';
import { BOOKS_SHOTS } from './shots/books.js';
import { FEATURE_SHOTS } from './shots/features.js';
import { FEATURE_SHOTS_B } from './shots/features-b.js';
import { HELP_SHOTS_A } from './shots/help-a.js';
import { HELP_SHOTS_B } from './shots/help-b.js';
import { HELP_SHOTS_C } from './shots/help-c.js';
import { HELP_SHOTS_D } from './shots/help-d.js';
import { HELP_SHOTS_E } from './shots/help-e.js';
import { LEARNING_SHOTS } from './shots/learning.js';
import { OG_SHOTS } from './shots/og.js';

export type { Shot, ShotKit } from './lib/shot-kit.js';

export const SHOTS: readonly Shot[] = [
  ...FEATURE_SHOTS, ...FEATURE_SHOTS_B, ...LEARNING_SHOTS, ...HELP_SHOTS_A, ...HELP_SHOTS_B, ...HELP_SHOTS_C, ...HELP_SHOTS_D, ...BOOKS_SHOTS, ...HELP_SHOTS_E, ...ACCOUNTING_SHOTS, ...ACC2_SHOTS, ...BLOG_SHOTS, ...OG_SHOTS,
];

/** The manifest key of a shot in a view (§C.5): `<key>.<desk|phone>.<ar|en>`; an `og.*` shot keeps its key. */
export function mediaKey(shotKey: string, view: string): string {
  if (shotKey.startsWith('og.')) return shotKey;
  const [lang, device] = view.split('-') as [string, string];
  return `${shotKey}.${device}.${lang}`;
}
