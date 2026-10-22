import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  LEARNING_PATHS,
  type LrnAccessRulesResponse, type LrnAccessRulesWrite, type LrnAcceptNoticeRequest, type LrnAttemptDetailDto, type LrnAttemptRow,
  type LrnAttemptVoidRequest, type LrnBankDto, type LrnBankWrite, type LrnContentCheckRequest, type LrnContentCheckResponse,
  type LrnCourseAnalyticsDto, type LrnCourseCreate, type LrnCourseDto, type LrnCourseLearnersResponse, type LrnCoursePatch, type LrnCourseRow,
  type LrnCredentialIssued, type LrnFileLink, type LrnEmbedCheckResponse, type LrnEmbedInput, type LrnLessonCreate, type LrnLessonDto, type LrnLessonPatch, type LrnMediaDto,
  type LrnMediaListResponse, type LrnMediaPatch, type LrnOutlineWrite, type LrnPrintQuizDto, type LrnQuestionDto,
  type LrnQuestionImportPreview, type LrnQuestionImportResult, type LrnQuestionListResponse, type LrnQuestionSaveResponse,
  type LrnQuestionWrite, type LrnQuizDto, type LrnQuizExamsWrite, type LrnQuizRow, type LrnQuizWrite, type LrnSettingsDto,
  type LrnSettingsWrite, type LrnStudentTabDto, type LrnUnitDto, type LrnUnitWrite, type LrnUploadCompleteRequest,
  type LrnUploadPartsResponse, type LrnUploadStart, type LrnUploadStartResponse, type LrnUsageDto,
} from '@ecms/shared';

type Query = Record<string, string | number | boolean | readonly (string | number)[] | null | undefined>;

function params(q: Query | undefined): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(q ?? {})) {
    if (v === null || v === undefined || v === '') continue;
    p = p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  return p;
}

/**
 * OWNER: L-W2. The staff side of «التعلّم» (LEARNING_PATHS, @ecms/shared learning/routes.ts; each comment there names
 * the DTO, the permission and the API work package: A1 settings / access / usage / student tab, A2 credentials, A3
 * authoring + files, Q1 bank + quizzes). Promise-based (one call per action); errors are the API's
 * `{code, message: {ar, en}}` (LEARNING_ERRORS), shown by Toast.error. Lives in the lazy learning chunk.
 */
@Injectable({ providedIn: 'root' })
export class LearningApi {
  private readonly http = inject(HttpClient);
  private get = <T>(url: string, q?: Query) => firstValueFrom(this.http.get<T>(url, { params: params(q) }));
  private post = <T>(url: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(url, body));
  private patch = <T>(url: string, body: unknown) => firstValueFrom(this.http.patch<T>(url, body));
  private put = <T>(url: string, body: unknown) => firstValueFrom(this.http.put<T>(url, body));
  private del = (url: string) => firstValueFrom(this.http.delete<void>(url));

  /* ---- settings, usage (A1) */
  settings = () => this.get<LrnSettingsDto>(LEARNING_PATHS.settings);
  saveSettings = (w: LrnSettingsWrite) => this.put<LrnSettingsDto>(LEARNING_PATHS.settings, w);
  acceptNotice = (r: LrnAcceptNoticeRequest) => this.post<LrnSettingsDto>(LEARNING_PATHS.acceptNotice, r);
  usage = () => this.get<LrnUsageDto>(LEARNING_PATHS.usage);

  /* ---- courses, units, lessons (A3) */
  courses = (q?: { status?: string | null; teacherId?: number | null; q?: string | null }) => this.get<LrnCourseRow[]>(LEARNING_PATHS.courses, q);
  createCourse = (c: LrnCourseCreate) => this.post<LrnCourseDto>(LEARNING_PATHS.courses, c);
  course = (id: number) => this.get<LrnCourseDto>(LEARNING_PATHS.course(id));
  patchCourse = (id: number, p: LrnCoursePatch) => this.patch<LrnCourseDto>(LEARNING_PATHS.course(id), p);
  archiveCourse = (id: number) => this.del(LEARNING_PATHS.course(id));
  publishCourse = (id: number) => this.post<LrnCourseDto>(LEARNING_PATHS.coursePublish(id));
  unpublishCourse = (id: number) => this.post<LrnCourseDto>(LEARNING_PATHS.courseUnpublish(id));
  saveOutline = (id: number, o: LrnOutlineWrite) => this.put<LrnCourseDto>(LEARNING_PATHS.courseOutline(id), o);
  addUnit = (courseId: number, u: LrnUnitWrite) => this.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(courseId), u);
  patchUnit = (id: number, u: LrnUnitWrite) => this.patch<LrnUnitDto>(LEARNING_PATHS.unit(id), u);
  deleteUnit = (id: number) => this.del(LEARNING_PATHS.unit(id));
  addLesson = (unitId: number, l: LrnLessonCreate) => this.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unitId), l);
  lesson = (id: number) => this.get<LrnLessonDto>(LEARNING_PATHS.lesson(id));
  patchLesson = (id: number, p: LrnLessonPatch) => this.patch<LrnLessonDto>(LEARNING_PATHS.lesson(id), p);
  deleteLesson = (id: number) => this.del(LEARNING_PATHS.lesson(id));
  publishLesson = (id: number) => this.post<LrnLessonDto>(LEARNING_PATHS.lessonPublish(id));
  unpublishLesson = (id: number) => this.post<LrnLessonDto>(LEARNING_PATHS.lessonUnpublish(id));
  /** Phase 9b (player-embeds): the server's parse of a pasted link / embed code (nothing saved) */
  embedCheck = (b: LrnEmbedInput) => this.post<LrnEmbedCheckResponse>(LEARNING_PATHS.embedCheck, b);
  contentCheck = (r: LrnContentCheckRequest) => this.post<LrnContentCheckResponse>(LEARNING_PATHS.contentCheck, r);

  /* ---- access, learners, analytics, grants, the student tab (A1) and credentials (A2) */
  access = (courseId: number) => this.get<LrnAccessRulesResponse>(LEARNING_PATHS.courseAccess(courseId));
  saveAccess = (courseId: number, w: LrnAccessRulesWrite) => this.put<LrnAccessRulesResponse>(LEARNING_PATHS.courseAccess(courseId), w);
  learners = (courseId: number, q?: { source?: string | null; q?: string | null; page?: number }) => this.get<LrnCourseLearnersResponse>(LEARNING_PATHS.courseLearners(courseId), q);
  analytics = (courseId: number) => this.get<LrnCourseAnalyticsDto>(LEARNING_PATHS.courseAnalytics(courseId));
  student = (id: number) => this.get<LrnStudentTabDto>(LEARNING_PATHS.student(id));
  issueCredential = (studentId: number) => this.post<LrnCredentialIssued>(LEARNING_PATHS.studentCredential(studentId));
  disableCredential = (studentId: number) => this.del(LEARNING_PATHS.studentCredential(studentId));
  resetDevices = (studentId: number) => this.del(LEARNING_PATHS.studentDevices(studentId));

  /* ---- files (A3) */
  media = (q?: { kind?: string | null; status?: string | null; q?: string | null; before?: number | null }) => this.get<LrnMediaListResponse>(LEARNING_PATHS.media, q);
  mediaItem = (id: number) => this.get<LrnMediaDto>(LEARNING_PATHS.mediaItem(id));
  patchMedia = (id: number, p: LrnMediaPatch) => this.patch<LrnMediaDto>(LEARNING_PATHS.mediaItem(id), p);
  deleteMedia = (id: number) => this.del(LEARNING_PATHS.mediaItem(id));
  mediaFile = (id: number) => this.get<LrnFileLink>(LEARNING_PATHS.mediaFile(id));
  startUpload = (s: LrnUploadStart) => this.post<LrnUploadStartResponse>(LEARNING_PATHS.uploads, s);
  moreParts = (mediaId: number, from: number, count: number) => this.post<LrnUploadPartsResponse>(LEARNING_PATHS.uploadParts(mediaId), { from, count });
  completeUpload = (mediaId: number, r: LrnUploadCompleteRequest) => this.post<LrnMediaDto>(LEARNING_PATHS.uploadComplete(mediaId), r);
  abortUpload = (mediaId: number) => this.del(LEARNING_PATHS.upload(mediaId));

  /* ---- bank and quizzes (Q1) */
  banks = () => this.get<LrnBankDto[]>(LEARNING_PATHS.banks);
  createBank = (w: LrnBankWrite) => this.post<LrnBankDto>(LEARNING_PATHS.banks, w);
  patchBank = (id: number, w: LrnBankWrite) => this.patch<LrnBankDto>(LEARNING_PATHS.bank(id), w);
  questions = (q: Query) => this.get<LrnQuestionListResponse>(LEARNING_PATHS.questions, q);
  question = (id: number) => this.get<LrnQuestionDto>(LEARNING_PATHS.question(id));
  createQuestion = (w: LrnQuestionWrite) => this.post<LrnQuestionSaveResponse>(LEARNING_PATHS.questions, w);
  saveQuestion = (id: number, w: LrnQuestionWrite) => this.patch<LrnQuestionSaveResponse>(LEARNING_PATHS.question(id), w);
  questionAction = (id: number, action: 'retire' | 'activate') => this.post<LrnQuestionDto>(LEARNING_PATHS.questionAction(id, action));
  importQuestions = (bankId: number, file: File) => {
    const form = new FormData();
    form.append('bankId', String(bankId));
    form.append('file', file, file.name);
    return this.post<LrnQuestionImportPreview>(LEARNING_PATHS.questionsImport, form);
  };
  commitImport = (jobId: string) => this.post<LrnQuestionImportResult>(LEARNING_PATHS.questionsImportCommit(jobId));
  template = (lang: 'ar' | 'en') => firstValueFrom(this.http.get(LEARNING_PATHS.questionsTemplate, { responseType: 'blob', params: { lang } }));
  quizzes = (q?: { status?: string | null; courseId?: number | null }) => this.get<LrnQuizRow[]>(LEARNING_PATHS.quizzes, q);
  createQuiz = (w: LrnQuizWrite) => this.post<LrnQuizDto>(LEARNING_PATHS.quizzes, w);
  quiz = (id: number) => this.get<LrnQuizDto>(LEARNING_PATHS.quiz(id));
  saveQuiz = (id: number, w: LrnQuizWrite) => this.patch<LrnQuizDto>(LEARNING_PATHS.quiz(id), w);
  publishQuiz = (id: number) => this.post<LrnQuizDto>(LEARNING_PATHS.quizPublish(id));
  closeQuiz = (id: number) => this.post<LrnQuizDto>(LEARNING_PATHS.quizClose(id));
  quizExams = (id: number, w: LrnQuizExamsWrite) => this.put<LrnQuizDto>(LEARNING_PATHS.quizExams(id), w);
  attempts = (quizId: number, q?: { status?: string | null }) => this.get<LrnAttemptRow[]>(LEARNING_PATHS.quizAttempts(quizId), q);
  attempt = (id: number) => this.get<LrnAttemptDetailDto>(LEARNING_PATHS.attempt(id));
  voidAttempt = (id: number, r: LrnAttemptVoidRequest) => this.post<LrnAttemptDetailDto>(LEARNING_PATHS.attemptAction(id, 'void'), r);
  reopenAttempt = (id: number) => this.post<LrnAttemptDetailDto>(LEARNING_PATHS.attemptAction(id, 'reopen'));
  printQuiz = (id: number, form: 'A' | 'B', key: boolean) => this.get<LrnPrintQuizDto>(LEARNING_PATHS.quizPrint(id), { form, key: key ? 1 : null });
}
