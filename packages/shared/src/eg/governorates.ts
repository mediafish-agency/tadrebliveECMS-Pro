import type { SelectionOption } from '../model.js';

/** The 27 Egyptian governorates. `nid` = national-ID governorate code. */
export const GOVERNORATES: (SelectionOption & { nid: string })[] = [
  { value: 'cairo', nid: '01', label: { ar: 'القاهرة', en: 'Cairo' } },
  { value: 'alexandria', nid: '02', label: { ar: 'الإسكندرية', en: 'Alexandria' }, aliases: ['اسكندرية', 'الاسكندريه'] },
  { value: 'port_said', nid: '03', label: { ar: 'بورسعيد', en: 'Port Said' }, aliases: ['بور سعيد'] },
  { value: 'suez', nid: '04', label: { ar: 'السويس', en: 'Suez' } },
  { value: 'damietta', nid: '11', label: { ar: 'دمياط', en: 'Damietta' } },
  { value: 'dakahlia', nid: '12', label: { ar: 'الدقهلية', en: 'Dakahlia' } },
  { value: 'sharqia', nid: '13', label: { ar: 'الشرقية', en: 'Sharqia' } },
  { value: 'qalyubia', nid: '14', label: { ar: 'القليوبية', en: 'Qalyubia' } },
  { value: 'kafr_el_sheikh', nid: '15', label: { ar: 'كفر الشيخ', en: 'Kafr El Sheikh' } },
  { value: 'gharbia', nid: '16', label: { ar: 'الغربية', en: 'Gharbia' } },
  { value: 'monufia', nid: '17', label: { ar: 'المنوفية', en: 'Monufia' } },
  { value: 'beheira', nid: '18', label: { ar: 'البحيرة', en: 'Beheira' } },
  { value: 'ismailia', nid: '19', label: { ar: 'الإسماعيلية', en: 'Ismailia' } },
  { value: 'giza', nid: '21', label: { ar: 'الجيزة', en: 'Giza' } },
  { value: 'beni_suef', nid: '22', label: { ar: 'بني سويف', en: 'Beni Suef' } },
  { value: 'fayoum', nid: '23', label: { ar: 'الفيوم', en: 'Fayoum' } },
  { value: 'minya', nid: '24', label: { ar: 'المنيا', en: 'Minya' } },
  { value: 'assiut', nid: '25', label: { ar: 'أسيوط', en: 'Assiut' } },
  { value: 'sohag', nid: '26', label: { ar: 'سوهاج', en: 'Sohag' } },
  { value: 'qena', nid: '27', label: { ar: 'قنا', en: 'Qena' } },
  { value: 'aswan', nid: '28', label: { ar: 'أسوان', en: 'Aswan' } },
  { value: 'luxor', nid: '29', label: { ar: 'الأقصر', en: 'Luxor' } },
  { value: 'red_sea', nid: '31', label: { ar: 'البحر الأحمر', en: 'Red Sea' } },
  { value: 'new_valley', nid: '32', label: { ar: 'الوادي الجديد', en: 'New Valley' } },
  { value: 'matrouh', nid: '33', label: { ar: 'مطروح', en: 'Matrouh' } },
  { value: 'north_sinai', nid: '34', label: { ar: 'شمال سيناء', en: 'North Sinai' } },
  { value: 'south_sinai', nid: '35', label: { ar: 'جنوب سيناء', en: 'South Sinai' } },
];

export const GOVERNORATE_BY_NID: Record<string, string> = Object.fromEntries(GOVERNORATES.map((g) => [g.nid, g.value]));
