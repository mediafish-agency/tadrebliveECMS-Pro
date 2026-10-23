/**
 * The kit's prices and plan facts, from the shared data — never typed in a creative or an ad (Phase 10, S7):
 * apps/api/src/cms/seed/plans.ts PHASE10_LAUNCH_PRICES (the owner's decisions, pinned to migration 0018's inserts by
 * apps/api/test/cms-seed/learning-copy.spec.ts) and LEARNING_COPY_FACTS (the pack's size and name). The ads write
 * them with Western digits and a thousands comma, as the site does: «الباقة الأساسية» 1,140 / 11,400 EGP,
 * «باقة التعلّم» 1,640 / 16,400 EGP, the extra learning storage 5 GB for 150 / 1,500 EGP.
 */
import { SAAS_BASIC_PLAN, SAAS_LEARNING_PLAN, SAAS_STORAGE_ADDON } from '@ecms/shared';
import { LEARNING_COPY_FACTS, PHASE10_LAUNCH_PRICES } from '../../apps/api/src/cms/seed/plans.js';

/** 1140 → «1,140» (the ads' and the site's figure). */
export const egp = (n: number): string => n.toLocaleString('en-US');

const of = (code: keyof typeof PHASE10_LAUNCH_PRICES) => ({ month: egp(PHASE10_LAUNCH_PRICES[code].month), year: egp(PHASE10_LAUNCH_PRICES[code].year) });

/** VAT included, EGP. */
export const PRICE = {
  basic: of(SAAS_BASIC_PLAN),
  learning: of(SAAS_LEARNING_PLAN),
  pack: of(SAAS_STORAGE_ADDON),
} as const;

/** The pack's size as the site writes it (`5 جيجابايت` / `5 GB`) and its name («مساحة تعلّم إضافية 5 جيجابايت»). */
export const PACK = { size: LEARNING_COPY_FACTS.packSize, name: LEARNING_COPY_FACTS.packName } as const;

/** Every figure a price line may show (check.ts allows these numbers and no other price). */
export const PRICE_NUMBERS: readonly string[] = [
  ...Object.values(PRICE).flatMap((p) => [p.month, p.year]),
  ...(PACK.size.en.match(/\d+/g) ?? []),
];
