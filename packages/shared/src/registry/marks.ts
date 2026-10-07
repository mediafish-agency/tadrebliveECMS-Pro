import type { ModelDef } from '../model.js';
import { MARK_RATINGS, markPercentSql, markRatingSql } from '../marks.js';
import { CREATED_AT, opt } from './common.js';

/** The rating «التقدير» as selection options (MARK_RATINGS). */
export const MARK_RATING_OPTIONS = MARK_RATINGS.map((r) => opt(r.key, r.label.ar, r.label.en, r.color));

/** SQL of an exam's group column through `exams` (aliased `t` for the exam model itself). */
const viaGroup = (col: string) => `(select g.${col} from groups g where g.id = t.group_id)`;
/** The same for an exam result (`t` = exam_results): through its exam's group. */
const viaExamGroup = (col: string) => `(select g.${col} from exams x join groups g on g.id = x.group_id where x.id = t.exam_id)`;
const viaExam = (col: string) => `(select x.${col} from exams x where x.id = t.exam_id)`;

/**
 * «الاختبارات»: one exam of one group (title, date, maximum). Created by POST API.exams.create (the same exam in several
 * equivalent groups at once share a `seriesKey`), never by the generic create; edited and deleted through the engine
 * (hooks: the maximum never drops below the highest score; a published exam is not deleted). Scores live in
 * `exam-result`; students and guardians only ever see a published exam.
 */
export const examModel: ModelDef = {
  name: 'exam', table: 'exams', scope: 'tenant', icon: 'file-pen-line',
  label: { one: { ar: 'اختبار', en: 'Exam' }, many: { ar: 'الاختبارات', en: 'Exams' } },
  rec: 'title', order: 'examDate desc, id desc', exportable: true,
  crud: { create: false },
  grantable: ['create'], // POST /api/exams (one exam, or a copy in each equivalent group) checks exam:create
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    title: { type: 'char', label: { ar: 'اسم الاختبار', en: 'Exam' }, required: true, maxLen: 120, search: true, sort: true, list: true, exp: true },
    groupId: {
      type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, required: true, readonly: true,
      relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, filter: true, groupBy: true, search: true, list: true, exp: true,
    },
    examDate: { type: 'date', label: { ar: 'تاريخ الاختبار', en: 'Exam date' }, required: true, filter: true, sort: true, groupBy: ['day', 'week', 'month'], list: true, exp: true },
    maxScore: { type: 'decimal', label: { ar: 'الدرجة العظمى', en: 'Maximum' }, required: true, min: 0.01, max: 1000, list: true, exp: true },
    teacherId: {
      type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, sql: viaGroup('teacher_id'),
      relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true,
    },
    subjectId: {
      type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, sql: viaGroup('subject_id'),
      relation: { model: 'subject', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true,
    },
    gradeId: {
      type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, sql: viaGroup('grade_id'),
      relation: { model: 'grade', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true,
    },
    published: { type: 'bool', label: { ar: 'منشور', en: 'Published' }, sql: 't.published_at is not null', filter: true, groupBy: true, list: true, exp: true },
    publishedAt: { type: 'datetime', label: { ar: 'تاريخ النشر', en: 'Published on' }, readonly: true, sort: true, list: 'optional', exp: true },
    publishedBy: {
      type: 'many2one', label: { ar: 'نُشر بواسطة', en: 'Published by' }, readonly: true,
      relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, exp: true,
    },
    resultsCount: {
      type: 'int', label: { ar: 'عدد الدرجات', en: 'Results' },
      sql: '(select count(*)::int from exam_results r where r.exam_id = t.id and (r.score is not null or r.absent))', sort: true, list: true,
    },
    /** Σ scores ÷ (scored results × maximum), truncated to one decimal; absences are not counted */
    avgPercent: {
      type: 'decimal', label: { ar: 'متوسط النسبة', en: 'Average %' },
      sql: markPercentSql('(select sum(r.score) from exam_results r where r.exam_id = t.id and r.score is not null)',
        '(select count(r.score) from exam_results r where r.exam_id = t.id) * t.max_score'),
      sort: true, list: 'optional', exp: true,
    },
    seriesKey: { type: 'char', label: { ar: 'نسخ الاختبار نفسه', en: 'Copies of the same exam' }, readonly: true, filter: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', maxLen: 500, exp: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'published', group: 'published', label: { ar: 'منشور', en: 'Published' }, domain: ['published', '=', true] },
    { key: 'draft', group: 'published', label: { ar: 'غير منشور', en: 'Not published' }, domain: ['published', '=', false] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['examDate', 'range', 'this_month'] },
    { key: 'mine', group: 'mine', label: { ar: 'اختباراتي', en: 'My exams' }, domain: ['teacherId', '=', '$teacher_id'] },
  ],
  form: [
    { label: { ar: 'بيانات الاختبار', en: 'Exam' }, fields: ['title', 'groupId', 'examDate', 'maxScore', 'notes'] },
    { label: { ar: 'النشر', en: 'Publishing' }, fields: ['published', 'publishedAt', 'publishedBy'] },
  ],
};

/**
 * A student's result in an exam (score out of the exam's maximum, or «غائب»), written only by PUT API.exams.results:
 * read-only in the engine (lists, filters, export). Percent and rating are computed («التقدير», MARK_RATINGS).
 */
export const examResultModel: ModelDef = {
  name: 'exam-result', table: 'examResults', scope: 'tenant', icon: 'list-checks',
  label: { one: { ar: 'نتيجة اختبار', en: 'Exam result' }, many: { ar: 'نتائج الاختبارات', en: 'Exam results' } },
  rec: 'id', order: 'examDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    examId: {
      type: 'many2one', label: { ar: 'الاختبار', en: 'Exam' }, readonly: true,
      relation: { model: 'exam', display: 'title', importKeys: [] }, filter: true, groupBy: true, search: true, list: true, exp: true,
    },
    studentId: {
      type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true,
      relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, groupBy: true, search: true, list: true, exp: true,
    },
    examDate: { type: 'date', label: { ar: 'تاريخ الاختبار', en: 'Exam date' }, sql: viaExam('exam_date'), filter: true, sort: true, groupBy: ['month'], list: true, exp: true },
    groupId: {
      type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, sql: viaExam('group_id'),
      relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true,
    },
    subjectId: {
      type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, sql: viaExamGroup('subject_id'),
      relation: { model: 'subject', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true,
    },
    teacherId: {
      type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, sql: viaExamGroup('teacher_id'),
      relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true,
    },
    score: { type: 'decimal', label: { ar: 'الدرجة', en: 'Score' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    maxScore: { type: 'decimal', label: { ar: 'الدرجة العظمى', en: 'Maximum' }, sql: viaExam('max_score'), list: true, exp: true },
    absent: { type: 'bool', label: { ar: 'غائب', en: 'Absent' }, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    percent: { type: 'decimal', label: { ar: 'النسبة المئوية', en: 'Percentage' }, sql: markPercentSql('t.score', viaExam('max_score')), filter: true, sort: true, agg: 'avg', list: true, exp: true },
    rating: { type: 'selection', label: { ar: 'التقدير', en: 'Rating' }, options: MARK_RATING_OPTIONS, sql: markRatingSql('t.score', viaExam('max_score')), filter: true, groupBy: true, list: true, exp: true },
    published: { type: 'bool', label: { ar: 'منشور', en: 'Published' }, sql: `(${viaExam('published_at')} is not null)`, filter: true, groupBy: true, list: 'optional', exp: true },
    note: { type: 'char', label: { ar: 'ملاحظة', en: 'Note' }, readonly: true, list: 'optional', exp: true },
    markedBy: { type: 'many2one', label: { ar: 'سُجّلت بواسطة', en: 'Entered by' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, exp: true },
    updatedAt: { type: 'datetime', label: { ar: 'آخر تعديل', en: 'Updated' }, readonly: true, sort: true, list: 'optional', exp: true },
  },
  filters: [
    { key: 'published', group: 'published', label: { ar: 'منشور', en: 'Published' }, domain: ['published', '=', true] },
    { key: 'absent', group: 'absent', label: { ar: 'غائب', en: 'Absent' }, domain: ['absent', '=', true] },
    { key: 'weak', group: 'rating', label: { ar: 'ضعيف', en: 'Weak' }, domain: ['rating', '=', 'weak'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['examDate', 'range', 'this_month'] },
  ],
};
