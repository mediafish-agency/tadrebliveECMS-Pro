import { CENTER_LEARN_TRIM_REASONS, LEARN_CATALOG_LIMITS, type CenterLearnTrim, type CenterLearnTrimReason, type CenterPublishIssue, type L, type Lang } from '@ecms/shared';

/** The i18n keys of the «التعلّم الإلكتروني» notice after «نشر الموقع» (item 20; website/{ar,en}.json overview.learnTrimmed). */
export const LEARN_TRIM_KEY = 'website.overview.learnTrimmed.';

/** The limit each reason names in its line (LEARN_CATALOG_LIMITS; the byte budget names none). */
const LIMIT: Record<CenterLearnTrimReason, number | null> = {
  courses_cap: LEARN_CATALOG_LIMITS.courses,
  lessons_cap: LEARN_CATALOG_LIMITS.lessonsPerCourse,
  previews_cap: LEARN_CATALOG_LIMITS.previewsPerCourse,
  preview_bytes: null,
  bytes: null,
};

/** The trims a publish warned about (`warnings`: its `learn_trimmed` issues); [] for an answer without warnings. */
export function learnTrimsOf(r: { warnings?: readonly CenterPublishIssue[] } | null | undefined): CenterLearnTrim[] {
  return (r?.warnings ?? []).filter((w) => w.code === 'learn_trimmed' && !!w.learn).map((w) => w.learn!);
}

/**
 * The notice's lines, one per reason in the builder's order: what was left out, named («…» in Arabic, “…” in English),
 * the limit in a «label: n» aside (docs/ARABIC-STYLE.md rule 10). `t` = the i18n lookup, `num` = the number format of
 * the UI's language.
 */
export function learnTrimLines(trims: readonly CenterLearnTrim[], lang: Lang, t: (key: string, params?: Record<string, unknown>) => string, num: (n: number) => string): string[] {
  const title = (l: L) => (lang === 'en' ? l.en.trim() || l.ar : l.ar);
  const sep = lang === 'ar' ? '، ' : ', ';
  const lines: string[] = [];
  for (const reason of CENTER_LEARN_TRIM_REASONS) {
    const mine = trims.filter((x) => x.reason === reason);
    if (!mine.length) continue;
    const names = mine.map((x) => {
      if (!x.course) return t(`${LEARN_TRIM_KEY}more`, { n: num(x.count) });
      const course = title(x.course.title);
      if (x.lesson) return t(`${LEARN_TRIM_KEY}previewOf`, { lesson: title(x.lesson), course });
      if (reason === 'lessons_cap') return t(`${LEARN_TRIM_KEY}lessonsOf`, { course, n: num(x.count) });
      return t(`${LEARN_TRIM_KEY}course`, { course });
    });
    const max = LIMIT[reason];
    lines.push(t(`${LEARN_TRIM_KEY}${reason}`, { names: names.join(sep), ...(max === null ? {} : { max: num(max) }) }));
  }
  return lines;
}
