/**
 * OWNER: L-W3. The «التعلّم» learner suites' center (portal-learn*.spec.ts), built through the staff API (L-W2's suites
 * drive the same screens in the browser): a fresh center listed in the `learning` and `portal` platform settings
 * (learning-staff-setup.ts), the portal on, «التعلّم» on with «كود الطالب» and «رقم المحمول» sign-in, one student (a
 * guardian's phone linked) with a code + PIN, one published course «في البوابة» for all students — a text lesson with
 * a formula, a YouTube lesson, a PDF lesson (the local learning store: the browser PUTs to /api/public/learn-files)
 * and a quiz lesson —, and two published quizzes: two questions on one page (review: answers after submitting), and a
 * one-minute quiz one question at a time without going back (the deadline).
 */
import { expect, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARNING_PROCESSOR_NOTICE, PORTAL_PROCESSOR_NOTICE,
  type LrnCourseDto, type LrnCredentialIssued, type LrnDoc, type LrnLessonDto, type LrnMediaDto, type LrnQuestionSaveResponse, type LrnQuizDto,
  type LrnUnitDto, type LrnUploadStartResponse, type PortalLoginLinkResponse,
} from '@ecms/shared';
import { Api, uniqueMobile } from './helpers/door.js';
import { learningCenter, type LearningCenter } from './learning-staff-setup.js';

export interface LearnFixture {
  center: LearningCenter;
  staff: Api;
  studentId: number;
  studentName: string;
  guardian: { local: string; e164: string };
  code: string;
  pin: string;
  courseId: number;
  courseTitle: string;
  lessons: { text: number; youtube: number; pdf: number; quiz: number };
  quiz: { id: number; title: string };
  timed: { id: number; title: string };
  youtubeId: string;
}

const doc = (...paras: string[]): LrnDoc => ({
  type: 'doc', schemaVersion: 1, content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
} as LrnDoc);

/** The smallest valid PDF (one empty page). */
export function tinyPdf(): Buffer {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function lesson(staff: Api, unitId: number, body: Record<string, unknown>, patch: Record<string, unknown> = {}): Promise<number> {
  const l = await staff.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unitId), body);
  if (Object.keys(patch).length) await staff.patch(LEARNING_PATHS.lesson(l.id), { rowVersion: l.rowVersion, ...patch });
  await staff.post(LEARNING_PATHS.lessonPublish(l.id), {});
  return l.id;
}

/** The center and its content (see the header). */
export async function learnFixture(page: Page, tag: string): Promise<LearnFixture> {
  const center = await learningCenter(page);
  const staff = await Api.login(center.url, center.login, center.password);
  // the portal, then «التعلّم» (the owner accepts both processor notices)
  expect((await staff.raw('POST', API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version })).ok()).toBe(true);
  await staff.put(API.portalAdmin.settings, { enabled: true });
  await staff.post(LEARNING_PATHS.acceptNotice, { version: LEARNING_PROCESSOR_NOTICE.version });
  await staff.put(LEARNING_PATHS.settings, { enabled: true, studentSignIn: 'phone_code' });

  const grade = (await staff.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  const guardian = uniqueMobile();
  const studentName = `مريم حسن ${tag}`;
  const studentId = (await staff.post<{ id: number }>(API.m('student'), { nameAr: studentName, gradeId: grade.id, guardianPhone: guardian.local })).id;
  const cred = await staff.post<LrnCredentialIssued>(LEARNING_PATHS.studentCredential(studentId), {});

  // the quizzes: a bank, two questions (one answer; true or false), then the quizzes
  const bank = await staff.post<{ id: number }>(LEARNING_PATHS.banks, { title: { ar: `بنك الفيزياء ${tag}`, en: '' } });
  const q1 = await staff.post<LrnQuestionSaveResponse>(LEARNING_PATHS.questions, {
    bankId: bank.id, type: 'mcq_single', stem: doc('ما وحدة قياس القوة؟'), points: 2,
    choices: [{ id: 'c1', doc: doc('نيوتن') }, { id: 'c2', doc: doc('جول') }, { id: 'c3', doc: doc('واط') }], answer: { correct: ['c1'] },
    explanation: doc('القوة تقاس بالنيوتن.'),
  });
  const q2 = await staff.post<LrnQuestionSaveResponse>(LEARNING_PATHS.questions, {
    bankId: bank.id, type: 'true_false', stem: doc('سرعة الضوء أكبر من سرعة الصوت.'), points: 1, choices: [], answer: { value: true },
  });
  const items = [{ kind: 'question', questionId: q1.question.id }, { kind: 'question', questionId: q2.question.id }];

  const course = await staff.post<LrnCourseDto>(LEARNING_PATHS.courses, {
    title: { ar: `الفيزياء للصف الثالث ${tag}`, en: `Physics ${tag}` }, summary: { ar: 'مقرر الفيزياء الإلكتروني', en: 'Online physics' }, visibility: 'portal',
  });
  const quizTitle = `اختبار القوة ${tag}`;
  const quiz = await staff.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: { ar: quizTitle, en: '' }, courseId: course.id, instructions: doc('أجب عن كل الأسئلة.'), items,
    settings: { attempts: 2, review: 'answers_after_submit', shuffleItems: false, shuffleChoices: false, timeLimitSec: 900 },
  });
  await staff.post(LEARNING_PATHS.quizPublish(quiz.id), {});
  const timedTitle = `اختبار سريع ${tag}`;
  const timed = await staff.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: { ar: timedTitle, en: '' }, courseId: course.id, items,
    settings: { attempts: 1, review: 'score', shuffleItems: false, shuffleChoices: false, timeLimitSec: 60, graceSec: 0, onePerPage: true, allowBack: false },
  });
  await staff.post(LEARNING_PATHS.quizPublish(timed.id), {});

  // the PDF: the local learning store's presigned PUT, then complete
  const pdf = tinyPdf();
  const up = await staff.post<LrnUploadStartResponse>(LEARNING_PATHS.uploads, { kind: 'pdf', name: 'ملخص الدرس.pdf', bytes: pdf.length, mime: 'application/pdf' });
  expect(up.mode).toBe('single');
  if (up.mode !== 'single') throw new Error('multipart');
  const put = await staff.ctx.fetch(new URL(up.url, center.url).toString(), { method: 'PUT', data: pdf, headers: up.headers });
  expect(put.ok(), `PUT the PDF → ${put.status()} ${await put.text()}`).toBe(true);
  const media = await staff.post<LrnMediaDto>(LEARNING_PATHS.uploadComplete(up.mediaId), { parts: [] });

  const unit = await staff.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الوحدة الأولى: القوة والحركة', en: 'Unit 1' } });
  const youtubeId = 'aqz-KE-bpKQ';
  const lessons = {
    text: await lesson(staff, unit.id, { kind: 'text', title: { ar: 'قانون نيوتن الثاني', en: 'Newton’s second law' } }, {
      body: { type: 'doc', schemaVersion: 1, content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'القوة تساوي ' }, { type: 'inlineMath', attrs: { latex: 'F = ma' } }, { type: 'text', text: ' دائمًا.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'نص الدرس للاختبار.' }] },
      ] },
      durationSec: 300,
    }),
    youtube: await lesson(staff, unit.id, { kind: 'youtube', title: { ar: 'شرح بالفيديو', en: 'Video' }, youtubeId }, { durationSec: 600, body: doc('شاهد الفيديو حتى النهاية.') }),
    pdf: await lesson(staff, unit.id, { kind: 'pdf', title: { ar: 'ملخص الوحدة', en: 'Summary' }, mediaId: media.id }, { allowDownload: false }),
    quiz: await lesson(staff, unit.id, { kind: 'quiz', title: { ar: 'اختبار الوحدة', en: 'Unit quiz' }, quizId: quiz.id }),
  };
  // a quiz is taken through a quiz lesson (Q1's reachability); the one-minute quiz has its own
  await lesson(staff, unit.id, { kind: 'quiz', title: { ar: 'اختبار سريع', en: 'Quick quiz' }, quizId: timed.id });
  await staff.put(LEARNING_PATHS.courseAccess(course.id), { rules: [{ kind: 'all_students' }] });
  await staff.post(LEARNING_PATHS.coursePublish(course.id), {});
  return {
    center, staff, studentId, studentName, guardian, code: cred.code, pin: cred.pin, courseId: course.id, courseTitle: course.title.ar, lessons,
    quiz: { id: quiz.id, title: quizTitle }, timed: { id: timed.id, title: timedTitle }, youtubeId,
  };
}

/** A staff login link for the guardian (the portal's `#t=` sign-in: no WhatsApp code needed). */
export async function guardianLink(f: LearnFixture): Promise<string> {
  const l = await f.staff.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId: f.studentId, phone: f.guardian.e164 });
  // the link names the API's idea of the web origin (DEV_WEB_PORT locally): the same page on the center under test
  return `${f.center.url}/portal/login${l.url.slice(l.url.indexOf('#'))}`;
}
