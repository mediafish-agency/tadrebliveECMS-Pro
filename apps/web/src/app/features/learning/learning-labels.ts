/**
 * OWNER: L-W2. The «التعلّم» statuses as badge options (ecms-status-badge: ok / warn / bad / info / muted) and the
 * lesson kinds with their icons. Egyptian MSA (docs/ARABIC-STYLE.md). Plain data of the lazy learning chunk.
 */
import type { LrnLessonKind, SelectionOption } from '@ecms/shared';

export const COURSE_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'draft', label: { ar: 'مسودة', en: 'Draft' }, color: 'muted' },
  { value: 'published', label: { ar: 'منشور', en: 'Published' }, color: 'ok' },
  { value: 'archived', label: { ar: 'مؤرشف', en: 'Archived' }, color: 'warn' },
];

export const LESSON_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'draft', label: { ar: 'مسودة', en: 'Draft' }, color: 'muted' },
  { value: 'published', label: { ar: 'منشور', en: 'Published' }, color: 'ok' },
];

export const VISIBILITY_OPTIONS: SelectionOption[] = [
  { value: 'public', label: { ar: 'عام (يظهر في موقع المركز)', en: 'Public (on the center’s website)' } },
  { value: 'portal', label: { ar: 'في البوابة (للطلاب المسجلين)', en: 'Portal (signed-in learners)' } },
  { value: 'hidden', label: { ar: 'مخفي (لمن أُتيح لهم فقط)', en: 'Hidden (learners with access only)' } },
];

export const MEDIA_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'uploading', label: { ar: 'جارٍ الرفع', en: 'Uploading' }, color: 'info' },
  { value: 'uploaded', label: { ar: 'تم الرفع', en: 'Uploaded' }, color: 'info' },
  { value: 'queued', label: { ar: 'في انتظار المعالجة', en: 'Queued' }, color: 'info' },
  { value: 'processing', label: { ar: 'جارٍ المعالجة', en: 'Processing' }, color: 'info' },
  { value: 'ready', label: { ar: 'جاهز', en: 'Ready' }, color: 'ok' },
  { value: 'failed', label: { ar: 'تعذّرت المعالجة', en: 'Failed' }, color: 'bad' },
  { value: 'deleted', label: { ar: 'محذوف', en: 'Deleted' }, color: 'muted' },
];

export const MEDIA_KIND_OPTIONS: SelectionOption[] = [
  { value: 'video', label: { ar: 'فيديو', en: 'Video' } },
  { value: 'pdf', label: { ar: 'ملف PDF', en: 'PDF' } },
  { value: 'image', label: { ar: 'صورة', en: 'Image' } },
];

export const QUIZ_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'draft', label: { ar: 'مسودة', en: 'Draft' }, color: 'muted' },
  { value: 'published', label: { ar: 'منشور', en: 'Published' }, color: 'ok' },
  { value: 'closed', label: { ar: 'مغلق', en: 'Closed' }, color: 'warn' },
  { value: 'archived', label: { ar: 'مؤرشف', en: 'Archived' }, color: 'muted' },
];

export const QUESTION_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'draft', label: { ar: 'مسودة', en: 'Draft' }, color: 'muted' },
  { value: 'active', label: { ar: 'مفعّل', en: 'Active' }, color: 'ok' },
  { value: 'retired', label: { ar: 'موقوف', en: 'Retired' }, color: 'warn' },
];

export const ATTEMPT_STATUS_OPTIONS: SelectionOption[] = [
  { value: 'in_progress', label: { ar: 'جارية', en: 'In progress' }, color: 'info' },
  { value: 'submitted', label: { ar: 'تم التسليم', en: 'Submitted' }, color: 'ok' },
  { value: 'auto_submitted', label: { ar: 'سُلّمت تلقائيًا', en: 'Auto-submitted' }, color: 'ok' },
  { value: 'graded', label: { ar: 'تم التصحيح', en: 'Graded' }, color: 'ok' },
  { value: 'void', label: { ar: 'ملغاة', en: 'Void' }, color: 'bad' },
];

export const CREDENTIAL_STATE_OPTIONS: SelectionOption[] = [
  { value: 'none', label: { ar: 'لم تُصدر', en: 'Not issued' }, color: 'muted' },
  { value: 'active', label: { ar: 'مفعّلة', en: 'Active' }, color: 'ok' },
  { value: 'disabled', label: { ar: 'موقوفة', en: 'Disabled' }, color: 'warn' },
  { value: 'locked', label: { ar: 'مقفلة مؤقتًا', en: 'Locked' }, color: 'bad' },
];

export const LESSON_KIND_ICONS: Readonly<Record<LrnLessonKind, string>> = {
  video: '@tui.clapperboard',
  youtube: '@tui.circle-play',
  text: '@tui.file-text',
  pdf: '@tui.file-type',
  quiz: '@tui.list-checks',
  /** Phase 9b (p9b-0's compile hunk; player-embeds owns it): a lesson from another platform */
  embed: '@tui.circle-play',
};
