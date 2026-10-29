/**
 * Default data seeded into every new center database (used by provisioning). The Arabic names were colloquial until
 * tenant migration 0003, which renames the rows a center has not edited (old → new: LEGACY_GRADE_NAMES and
 * LEGACY_PLAN_NAMES in @ecms/shared). Change a name here only together with a new migration of that kind.
 */
export const SEED_SEQUENCES = [
  { code: 'student', prefix: 'ST', padding: 5, nextValue: 1, reset: 'never' as const },
  { code: 'group', prefix: 'G', padding: 4, nextValue: 1, reset: 'never' as const },
  { code: 'receipt', prefix: 'RC', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'teacher', prefix: 'T', padding: 3, nextValue: 1, reset: 'never' as const },
  /** refund vouchers RF-YYYY-NNNNNN (tenant migration 0009 adds it to existing centers; the receipt-prefix setting never renames it) */
  { code: 'refund', prefix: 'RF', padding: 6, nextValue: 1, reset: 'yearly' as const },
  /**
   * «الكتب والمذكرات» (tenant migration 0022 adds them to existing centers): items IT00001, orders BO-YYYY-NNNNNN, goods
   * receipts GR-…, walk-in sales WS-…, and the internal barcode counter (29 + ten digits; the API adds the EAN check digit)
   */
  { code: 'inv_item', prefix: 'IT', padding: 5, nextValue: 1, reset: 'never' as const },
  { code: 'inv_order', prefix: 'BO', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'inv_receipt', prefix: 'GR', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'inv_sale', prefix: 'WS', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'inv_barcode', prefix: '29', padding: 10, nextValue: 1, reset: 'never' as const },
  /**
   * «الحسابات» (tenant migration 0025 adds them to existing centers): expenses EX-YYYY-NNNNNN, other income OI-…, cash in /
   * out and transfers CT-…, cash shifts SH-…, manual journals MJ-…
   */
  { code: 'acc_expense', prefix: 'EX', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'acc_income', prefix: 'OI', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'acc_transfer', prefix: 'CT', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'acc_shift', prefix: 'SH', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'acc_journal', prefix: 'MJ', padding: 6, nextValue: 1, reset: 'yearly' as const },
  /** ACC-2 (tenant migration 0026 adds them to existing centers): vendor bills VB-YYYY-NNNNNN, vendor payments VP-… */
  { code: 'acc_vendor_bill', prefix: 'VB', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'acc_vendor_payment', prefix: 'VP', padding: 6, nextValue: 1, reset: 'yearly' as const },
];

export const SEED_GRADES = [
  { stage: 'kg', level: 1, nameAr: 'رياض الأطفال - المستوى الأول', shortAr: 'KG1', nameEn: 'KG 1', sequence: 1 },
  { stage: 'kg', level: 2, nameAr: 'رياض الأطفال - المستوى الثاني', shortAr: 'KG2', nameEn: 'KG 2', sequence: 2 },
  { stage: 'primary', level: 1, nameAr: 'الصف الأول الابتدائي', shortAr: 'الأول الابتدائي', nameEn: 'Primary 1', sequence: 11 },
  { stage: 'primary', level: 2, nameAr: 'الصف الثاني الابتدائي', shortAr: 'الثاني الابتدائي', nameEn: 'Primary 2', sequence: 12 },
  { stage: 'primary', level: 3, nameAr: 'الصف الثالث الابتدائي', shortAr: 'الثالث الابتدائي', nameEn: 'Primary 3', sequence: 13 },
  { stage: 'primary', level: 4, nameAr: 'الصف الرابع الابتدائي', shortAr: 'الرابع الابتدائي', nameEn: 'Primary 4', sequence: 14 },
  { stage: 'primary', level: 5, nameAr: 'الصف الخامس الابتدائي', shortAr: 'الخامس الابتدائي', nameEn: 'Primary 5', sequence: 15 },
  { stage: 'primary', level: 6, nameAr: 'الصف السادس الابتدائي', shortAr: 'السادس الابتدائي', nameEn: 'Primary 6', sequence: 16 },
  { stage: 'preparatory', level: 1, nameAr: 'الصف الأول الإعدادي', shortAr: 'الأول الإعدادي', nameEn: 'Preparatory 1', sequence: 21 },
  { stage: 'preparatory', level: 2, nameAr: 'الصف الثاني الإعدادي', shortAr: 'الثاني الإعدادي', nameEn: 'Preparatory 2', sequence: 22 },
  { stage: 'preparatory', level: 3, nameAr: 'الصف الثالث الإعدادي', shortAr: 'الثالث الإعدادي', nameEn: 'Preparatory 3', sequence: 23 },
  { stage: 'secondary', level: 1, nameAr: 'الصف الأول الثانوي', shortAr: 'الأول الثانوي', nameEn: 'Secondary 1', sequence: 31 },
  { stage: 'secondary', level: 2, nameAr: 'الصف الثاني الثانوي', shortAr: 'الثاني الثانوي', nameEn: 'Secondary 2', sequence: 32 },
  { stage: 'secondary', level: 3, nameAr: 'الصف الثالث الثانوي', shortAr: 'الثالث الثانوي', nameEn: 'Secondary 3', sequence: 33 },
];

export const SEED_PLANS = [
  { nameAr: 'اشتراك شهري', nameEn: 'Monthly subscription', type: 'monthly' as const, amount: 300, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'بالحصة', nameEn: 'Per session', type: 'per_session' as const, amount: 80, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'الدورة كاملة', nameEn: 'Full course', type: 'full_course' as const, amount: 2500, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'تقسيط على 3 دفعات', nameEn: '3 installments', type: 'installments' as const, amount: 2700, installmentsCount: 3, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
];
