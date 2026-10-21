/**
 * The equation palettes of the editor's math popover and of the help article (Phase 9; docs/PHASE9-LMS-PLAN.md §7.6).
 * Step 0 fixes the TYPES and the GROUPS; the ENTRIES are W1's (this file is the one shared file W1 edits: it fills
 * `entries`, never renames a group). Each entry inserts `latex` (`#?` = a placeholder MathLive / the LaTeX tab selects)
 * or wraps the selection (`wrap`). Plain data, any chunk.
 */
import type { L } from '../i18n.js';

export interface LrnPaletteEntry {
  latex: string;
  label: L;
  kind: 'insert' | 'wrap';
}

export const LRN_PALETTE_GROUP_KEYS = ['algebra', 'calculus', 'geometry', 'vectors', 'physics', 'chemistry', 'greek', 'sets'] as const;
export type LrnPaletteGroupKey = (typeof LRN_PALETTE_GROUP_KEYS)[number];

export interface LrnPaletteGroup {
  key: LrnPaletteGroupKey;
  label: L;
  entries: LrnPaletteEntry[];
}

/** `{latex, label, kind}` in one line (the entries below). */
const e = (latex: string, ar: string, en: string, kind: LrnPaletteEntry['kind'] = 'insert'): LrnPaletteEntry => ({ latex, label: { ar, en }, kind });

/**
 * The groups in display order (§7.6; W1's entries). Every `latex` renders with KaTeX 0.19.0 + mhchem and the fixed
 * macros (LRN_MATH_MACROS: `\abs`, `\dv`, `\pdv`, `\R`…) — palettes.spec.ts renders each one. `wrap` entries put the
 * selection in their FIRST `#?`. The chemistry group is mhchem: the math tabs insert it as written (`\ce{…}`); the
 * chemistry tab (a `chem` node) inserts the text inside `\ce{…}`. MathLive renders neither `\ce` nor `\pu`, so its
 * tab offers those entries only through the LaTeX tab.
 */
export const LRN_PALETTES: readonly LrnPaletteGroup[] = [
  {
    key: 'algebra', label: { ar: 'الجبر', en: 'Algebra' }, entries: [
      e('\\frac{#?}{#?}', 'كسر', 'Fraction', 'wrap'),
      e('#?^{#?}', 'أس', 'Power', 'wrap'),
      e('#?_{#?}', 'دليل سفلي', 'Subscript', 'wrap'),
      e('\\sqrt{#?}', 'جذر تربيعي', 'Square root', 'wrap'),
      e('\\sqrt[#?]{#?}', 'جذر نوني', 'nth root'),
      e('\\abs{#?}', 'القيمة المطلقة', 'Absolute value', 'wrap'),
      e('\\left(#?\\right)', 'أقواس', 'Parentheses', 'wrap'),
      e('\\pm', 'موجب أو سالب', 'Plus or minus'),
      e('\\times', 'ضرب', 'Times'),
      e('\\div', 'قسمة', 'Divided by'),
      e('\\le', 'أصغر من أو يساوي', 'Less than or equal to'),
      e('\\ge', 'أكبر من أو يساوي', 'Greater than or equal to'),
      e('\\ne', 'لا يساوي', 'Not equal to'),
      e('\\approx', 'يساوي تقريبًا', 'Approximately equal to'),
      e('\\log_{#?}{#?}', 'لوغاريتم', 'Logarithm'),
      e('\\ln{#?}', 'اللوغاريتم الطبيعي', 'Natural logarithm'),
    ],
  },
  {
    key: 'calculus', label: { ar: 'التفاضل والتكامل', en: 'Calculus' }, entries: [
      e('\\lim_{x\\to #?}', 'نهاية', 'Limit'),
      e('\\sum_{i=1}^{n}', 'مجموع', 'Sum'),
      e('\\prod_{i=1}^{n}', 'حاصل ضرب متتالية', 'Product'),
      e('\\int #?\\,dx', 'تكامل', 'Integral'),
      e('\\int_{#?}^{#?}', 'تكامل محدد', 'Definite integral'),
      e('\\dv{y}{x}', 'مشتقة', 'Derivative'),
      e('\\pdv{f}{x}', 'مشتقة جزئية', 'Partial derivative'),
      e("f'(x)", 'المشتقة الأولى', 'First derivative'),
      e('\\infty', 'ما لا نهاية', 'Infinity'),
      e('\\to', 'يؤول إلى', 'Tends to'),
    ],
  },
  {
    key: 'geometry', label: { ar: 'الهندسة وحساب المثلثات', en: 'Geometry and trigonometry' }, entries: [
      e('\\angle', 'زاوية', 'Angle'),
      e('\\triangle', 'مثلث', 'Triangle'),
      e('\\parallel', 'يوازي', 'Parallel to'),
      e('\\perp', 'عمودي على', 'Perpendicular to'),
      e('\\cong', 'يطابق', 'Congruent to'),
      e('\\sim', 'يشابه', 'Similar to'),
      e('\\overline{#?}', 'قطعة مستقيمة', 'Line segment', 'wrap'),
      e('#?^\\circ', 'درجة', 'Degrees', 'wrap'),
      e('\\sin', 'جا (sin)', 'Sine'),
      e('\\cos', 'جتا (cos)', 'Cosine'),
      e('\\tan', 'ظا (tan)', 'Tangent'),
      e('\\pi', 'ط (π)', 'Pi'),
      e('\\theta', 'ثيتا (θ)', 'Theta'),
    ],
  },
  {
    key: 'vectors', label: { ar: 'المتجهات والمصفوفات', en: 'Vectors and matrices' }, entries: [
      e('\\vec{#?}', 'متجه', 'Vector', 'wrap'),
      e('\\hat{#?}', 'متجه وحدة', 'Unit vector', 'wrap'),
      e('\\vb{#?}', 'متجه بخط عريض', 'Bold vector', 'wrap'),
      e('\\norm{#?}', 'طول المتجه', 'Norm', 'wrap'),
      e('\\cdot', 'ضرب قياسي', 'Dot product'),
      e('\\times', 'ضرب اتجاهي', 'Cross product'),
      e('\\begin{pmatrix}#? & #?\\\\ #? & #?\\end{pmatrix}', 'مصفوفة 2×2', '2×2 matrix'),
      e('\\begin{pmatrix}#? & #? & #?\\\\ #? & #? & #?\\\\ #? & #? & #?\\end{pmatrix}', 'مصفوفة 3×3', '3×3 matrix'),
      e('\\begin{vmatrix}#? & #?\\\\ #? & #?\\end{vmatrix}', 'محدد', 'Determinant'),
    ],
  },
  {
    key: 'physics', label: { ar: 'الفيزياء', en: 'Physics' }, entries: [
      e('F = ma', 'القانون الثاني لنيوتن', "Newton's second law"),
      e('v = u + at', 'معادلة الحركة الأولى', 'First equation of motion'),
      e('E = mc^2', 'تكافؤ الكتلة والطاقة', 'Mass–energy equivalence'),
      e('V = IR', 'قانون أوم', "Ohm's law"),
      e('\\lambda', 'لامدا (الطول الموجي)', 'Lambda (wavelength)'),
      e('\\Omega', 'أوم (Ω)', 'Ohm (Ω)'),
      e('\\mu', 'ميو (μ)', 'Mu (μ)'),
      e('\\Delta', 'دلتا (التغير)', 'Delta (change)'),
      e('\\pu{#? m/s}', 'وحدة السرعة', 'Speed unit'),
      e('\\pu{#? m/s^2}', 'وحدة العجلة', 'Acceleration unit'),
      e('\\pu{#? N}', 'وحدة القوة', 'Force unit'),
      e('\\unit{#?}', 'وحدة قياس', 'Unit', 'wrap'),
    ],
  },
  {
    key: 'chemistry', label: { ar: 'الكيمياء', en: 'Chemistry' }, entries: [
      e('\\ce{->}', 'سهم التفاعل', 'Reaction arrow'),
      e('\\ce{<=>}', 'تفاعل انعكاسي', 'Reversible reaction'),
      e('\\ce{->[\\Delta]}', 'بالتسخين', 'With heat'),
      e('\\ce{^{2+}}', 'شحنة موجبة', 'Positive charge'),
      e('\\ce{^{2-}}', 'شحنة سالبة', 'Negative charge'),
      e('\\ce{_{(aq)}}', 'محلول مائي (aq)', 'Aqueous (aq)'),
      e('\\ce{_{(s)}}', 'صلب (s)', 'Solid (s)'),
      e('\\ce{_{(l)}}', 'سائل (l)', 'Liquid (l)'),
      e('\\ce{_{(g)}}', 'غاز (g)', 'Gas (g)'),
      e('\\ce{^{14}_{6}C}', 'نظير', 'Isotope'),
      e('\\ce{v}', 'راسب', 'Precipitate'),
      e('\\ce{^}', 'غاز متصاعد', 'Gas evolved'),
    ],
  },
  {
    key: 'greek', label: { ar: 'الحروف اليونانية', en: 'Greek letters' }, entries: [
      e('\\alpha', 'ألفا (α)', 'Alpha'),
      e('\\beta', 'بيتا (β)', 'Beta'),
      e('\\gamma', 'جاما (γ)', 'Gamma'),
      e('\\delta', 'دلتا (δ)', 'Delta'),
      e('\\varepsilon', 'إبسيلون (ε)', 'Epsilon'),
      e('\\theta', 'ثيتا (θ)', 'Theta'),
      e('\\lambda', 'لامدا (λ)', 'Lambda'),
      e('\\mu', 'ميو (μ)', 'Mu'),
      e('\\pi', 'باي (π)', 'Pi'),
      e('\\rho', 'رو (ρ)', 'Rho'),
      e('\\sigma', 'سيجما (σ)', 'Sigma'),
      e('\\varphi', 'فاي (φ)', 'Phi'),
      e('\\omega', 'أوميجا (ω)', 'Omega'),
      e('\\Delta', 'دلتا كبيرة (Δ)', 'Capital delta'),
      e('\\Sigma', 'سيجما كبيرة (Σ)', 'Capital sigma'),
      e('\\Omega', 'أوميجا كبيرة (Ω)', 'Capital omega'),
    ],
  },
  {
    key: 'sets', label: { ar: 'المجموعات والمنطق', en: 'Sets and logic' }, entries: [
      e('\\in', 'ينتمي إلى', 'Element of'),
      e('\\notin', 'لا ينتمي إلى', 'Not an element of'),
      e('\\subset', 'مجموعة جزئية من', 'Subset of'),
      e('\\cup', 'اتحاد', 'Union'),
      e('\\cap', 'تقاطع', 'Intersection'),
      e('\\varnothing', 'المجموعة الخالية', 'Empty set'),
      e('\\{#?\\}', 'مجموعة', 'Set', 'wrap'),
      e('\\R', 'الأعداد الحقيقية', 'Real numbers'),
      e('\\N', 'الأعداد الطبيعية', 'Natural numbers'),
      e('\\Z', 'الأعداد الصحيحة', 'Integers'),
      e('\\Q', 'الأعداد النسبية', 'Rational numbers'),
      e('\\forall', 'لكل', 'For all'),
      e('\\exists', 'يوجد', 'There exists'),
      e('\\Rightarrow', 'يؤدي إلى', 'Implies'),
      e('\\Leftrightarrow', 'إذا وفقط إذا', 'If and only if'),
    ],
  },
];
