/** Default data seeded into every new center database (used by provisioning). */
export const SEED_SEQUENCES = [
  { code: 'student', prefix: 'ST', padding: 5, nextValue: 1, reset: 'never' as const },
  { code: 'group', prefix: 'G', padding: 4, nextValue: 1, reset: 'never' as const },
  { code: 'receipt', prefix: 'RC', padding: 6, nextValue: 1, reset: 'yearly' as const },
  { code: 'teacher', prefix: 'T', padding: 3, nextValue: 1, reset: 'never' as const },
];

export const SEED_GRADES = [
  { stage: 'kg', level: 1, nameAr: 'روضة أولى', shortAr: 'KG1', nameEn: 'KG 1', sequence: 1 },
  { stage: 'kg', level: 2, nameAr: 'روضة تانية', shortAr: 'KG2', nameEn: 'KG 2', sequence: 2 },
  { stage: 'primary', level: 1, nameAr: 'الصف الأول الابتدائي', shortAr: 'أولى ابتدائي', nameEn: 'Primary 1', sequence: 11 },
  { stage: 'primary', level: 2, nameAr: 'الصف الثاني الابتدائي', shortAr: 'تانية ابتدائي', nameEn: 'Primary 2', sequence: 12 },
  { stage: 'primary', level: 3, nameAr: 'الصف الثالث الابتدائي', shortAr: 'تالتة ابتدائي', nameEn: 'Primary 3', sequence: 13 },
  { stage: 'primary', level: 4, nameAr: 'الصف الرابع الابتدائي', shortAr: 'رابعة ابتدائي', nameEn: 'Primary 4', sequence: 14 },
  { stage: 'primary', level: 5, nameAr: 'الصف الخامس الابتدائي', shortAr: 'خامسة ابتدائي', nameEn: 'Primary 5', sequence: 15 },
  { stage: 'primary', level: 6, nameAr: 'الصف السادس الابتدائي', shortAr: 'سادسة ابتدائي', nameEn: 'Primary 6', sequence: 16 },
  { stage: 'preparatory', level: 1, nameAr: 'الصف الأول الإعدادي', shortAr: 'أولى إعدادي', nameEn: 'Preparatory 1', sequence: 21 },
  { stage: 'preparatory', level: 2, nameAr: 'الصف الثاني الإعدادي', shortAr: 'تانية إعدادي', nameEn: 'Preparatory 2', sequence: 22 },
  { stage: 'preparatory', level: 3, nameAr: 'الصف الثالث الإعدادي', shortAr: 'تالتة إعدادي', nameEn: 'Preparatory 3', sequence: 23 },
  { stage: 'secondary', level: 1, nameAr: 'الصف الأول الثانوي', shortAr: 'أولى ثانوي', nameEn: 'Secondary 1', sequence: 31 },
  { stage: 'secondary', level: 2, nameAr: 'الصف الثاني الثانوي', shortAr: 'تانية ثانوي', nameEn: 'Secondary 2', sequence: 32 },
  { stage: 'secondary', level: 3, nameAr: 'الصف الثالث الثانوي', shortAr: 'تالتة ثانوي', nameEn: 'Secondary 3', sequence: 33 },
];

export const SEED_PLANS = [
  { nameAr: 'اشتراك شهري', nameEn: 'Monthly subscription', type: 'monthly' as const, amount: 300, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'بالحصة', nameEn: 'Per session', type: 'per_session' as const, amount: 80, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'الكورس كامل', nameEn: 'Full course', type: 'full_course' as const, amount: 2500, installmentsCount: 1, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
  { nameAr: 'تقسيط على 3 دفعات', nameEn: '3 installments', type: 'installments' as const, amount: 2700, installmentsCount: 3, intervalMonths: 1, registrationFee: 0, dueDay: 1 },
];
