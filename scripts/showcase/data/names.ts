/**
 * Fixed, fictitious name lists of the showcase center «مركز النور التعليمي» (docs/SHOWCASE.md). Common Egyptian names,
 * combined by the seed's seeded generator (mulberry32, seed 7): the same lists and the same seed always give the same
 * people. No real person is meant; every phone of the showcase is 0100000xxxx.
 */

export const MALE_FIRST = [
  'محمد', 'أحمد', 'محمود', 'مصطفى', 'يوسف', 'عمر', 'علي', 'حسن', 'خالد', 'كريم', 'عبد الرحمن', 'إبراهيم', 'مازن',
  'زياد', 'آدم', 'سيف', 'أنس', 'عمرو', 'ياسين', 'مروان', 'حمزة', 'بلال', 'إسلام', 'طارق', 'هشام', 'أدهم',
] as const;

export const FEMALE_FIRST = [
  'مريم', 'سارة', 'نور', 'فاطمة', 'آية', 'ملك', 'جنى', 'هنا', 'رنا', 'ندى', 'سلمى', 'ياسمين', 'شهد', 'رقية',
  'حبيبة', 'منة الله', 'روان', 'لجين', 'فرح', 'نورهان', 'إسراء', 'بسمة', 'هاجر', 'ريم', 'دينا', 'جميلة',
] as const;

/** fathers' (and grandfathers') first names: a student is «<first> <father> <family>» */
export const FATHER_FIRST = [
  'أحمد', 'محمد', 'محمود', 'مصطفى', 'إبراهيم', 'خالد', 'حسام', 'عادل', 'شريف', 'وائل', 'طارق', 'سامح', 'هاني',
  'أيمن', 'ياسر', 'عمرو', 'تامر', 'رامي', 'حسين', 'جمال', 'أشرف', 'مجدي', 'عصام', 'نبيل',
] as const;

export const FAMILY = [
  'الشافعي', 'عبد العزيز', 'السيد', 'حسنين', 'عبد الحميد', 'الشربيني', 'النجار', 'فرج', 'منصور', 'المصري',
  'رضوان', 'شاهين', 'سليمان', 'الجمل', 'عثمان', 'البنا', 'زكي', 'حجازي', 'سالم', 'عبد الفتاح', 'الدسوقي', 'فهمي',
] as const;

export const SCHOOLS = [
  'مدرسة النصر الثانوية', 'مدرسة الأورمان التجريبية', 'مدرسة السعيدية الثانوية', 'مدرسة الحرية للغات',
  'مدرسة جمال عبد الناصر الثانوية', 'مدرسة الشهيد أحمد حمدي الإعدادية', 'مدرسة الإبراهيمية الثانوية',
] as const;

export const AREAS = ['الدقي', 'المهندسين', 'العجوزة', 'بولاق الدكرور', 'الهرم', 'فيصل', 'إمبابة', 'العمرانية'] as const;

/** The staff of the showcase center (owner, secretary, reception, teachers) — fixed, not drawn. */
export const STAFF = {
  owner: { name: 'محمد عبد الرحيم', phone: '01000000010' },
  secretary: { name: 'نهى سعيد', phone: '01000000011' },
  reception: { name: 'استقبال الدور الأرضي', login: 'reception1', phone: '01000000012' },
  kiosk: { name: 'جهاز الحضور الذاتي — المدخل', login: 'kiosk1' },
  teachers: [
    { key: 'math', nameAr: 'أحمد سمير', nameEn: 'Ahmed Samir', title: 'mr', phone: '01000000021', years: 14, headline: { ar: 'مدرس الرياضيات للمرحلة الثانوية', en: 'Secondary mathematics teacher' } },
    { key: 'physics', nameAr: 'منى عبد الله', nameEn: 'Mona Abdallah', title: 'ms', phone: '01000000022', years: 11, headline: { ar: 'مدرسة الفيزياء للمرحلة الثانوية', en: 'Secondary physics teacher' } },
    { key: 'english', nameAr: 'كريم فؤاد', nameEn: 'Karim Fouad', title: 'mr', phone: '01000000023', years: 9, headline: { ar: 'مدرس اللغة الإنجليزية', en: 'English teacher' } },
    { key: 'arabic', nameAr: 'هبة السيد', nameEn: 'Heba El-Sayed', title: 'ms', phone: '01000000024', years: 12, headline: { ar: 'مدرسة اللغة العربية', en: 'Arabic teacher' } },
  ],
} as const;

/** Lesson titles by subject key (lesson n → TOPICS[subject][n - 1]). */
export const TOPICS: Record<string, readonly string[]> = {
  math: ['التفاضل: النهايات', 'قواعد الاشتقاق', 'مشتقة الدوال المثلثية', 'المشتقات العليا', 'تطبيقات المشتقة', 'التكامل غير المحدد',
    'طرق التكامل', 'التكامل المحدد', 'المساحات', 'الحجوم الدورانية', 'مراجعة الوحدة الأولى', 'الاستاتيكا: المحصلة', 'الاتزان', 'العزوم',
    'الديناميكا: الحركة المستقيمة', 'قوانين نيوتن', 'الشغل والطاقة', 'مراجعة عامة'],
  physics: ['التيار الكهربي وقانون أوم', 'توصيل المقاومات', 'قانونا كيرشوف', 'التأثير المغناطيسي للتيار', 'الحث الكهرومغناطيسي',
    'المولد الكهربي', 'المحول الكهربي', 'دوائر التيار المتردد', 'الفيزياء الحديثة', 'الأشعة السينية', 'الليزر', 'الإلكترونيات الحديثة',
    'مراجعة الوحدة الأولى', 'تدريبات متنوعة', 'حل امتحانات سابقة', 'مراجعة عامة', 'المراجعة النهائية', 'اختبار شامل'],
  english: ['Unit 1: Reading', 'Unit 1: Grammar', 'Unit 2: Vocabulary', 'Unit 2: Writing', 'Unit 3: Reading', 'Unit 3: Grammar',
    'Unit 4: Listening', 'Unit 4: Writing', 'Revision 1', 'Unit 5: Reading', 'Unit 5: Grammar', 'Unit 6: Vocabulary', 'Unit 6: Writing',
    'Revision 2', 'Story: Chapter 1', 'Story: Chapter 2', 'Exam practice', 'Final revision'],
  arabic: ['النحو: المبتدأ والخبر', 'كان وأخواتها', 'إن وأخواتها', 'البلاغة: التشبيه', 'الاستعارة', 'النصوص: قصيدة الوطن', 'القراءة',
    'التعبير الوظيفي', 'الأدب: العصر الجاهلي', 'النحو: المفعول به', 'المفعول المطلق', 'مراجعة الوحدة الأولى', 'القصة', 'التعبير الإبداعي',
    'البلاغة: الكناية', 'النحو: الحال', 'تدريبات متنوعة', 'مراجعة عامة'],
};
