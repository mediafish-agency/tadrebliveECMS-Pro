import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  LEARN_PATHS, LEARN_SIGN_IN_PATHS,
  type AttemptAnswersRequest, type AttemptNextRequest, type AttemptResult, type AttemptReview, type AttemptSaved, type AttemptView,
  type LearnCourseView, type LearnCoursesResponse, type LearnLessonView, type LearnMe, type LearnProgressRequest, type LearnSummary,
  type LrnFileLink, type PlayBeat, type PlayBeatAnswer, type PlayStart, type PlayStartRequest, type PortalAuthResponse, type PortalCodeSignInRequest,
  type PortalPinChangeRequest, type QuizIntro,
} from '@ecms/shared';
import { errorCode } from '@ecms/client/portal/portal-errors';
import { X_ECMS, endReason } from '@ecms/client/portal/portal-session.port';
import { PortalSession } from '../portal-session';

type Method = 'GET' | 'POST' | 'PUT';

/**
 * OWNER: L-W3. Every call of «التعلّم» in the portal (@ecms/shared LEARN_PATHS / LEARN_SIGN_IN_PATHS; DTOs in
 * learning/dto.ts). The session handling is PortalApi's, word for word (the portal token of PortalSession, one refresh
 * and one retry on a 401, `portal_no_access` / `portal_revoked` end the session); on top of it a 403
 * `learn_notice_required` (the learning privacy addendum, a new version since this page opened) sends LearnState back to
 * the notice through `onNoticeRequired`.
 */
@Injectable({ providedIn: 'root' })
export class LearnApi {
  private http = inject(HttpClient);
  private session = inject(PortalSession);
  /** set by LearnState: a learner call answered 403 learn_notice_required */
  onNoticeRequired: (() => void) | null = null;
  /** the token of the last call (a keepalive write cannot wait for a refresh) */
  private lastToken: string | null = null;

  /* ------------------------------------------------------------------ public: «الدخول بكود الطالب» */

  codeSignIn(body: PortalCodeSignInRequest): Promise<PortalAuthResponse> {
    return firstValueFrom(this.http.post<PortalAuthResponse>(LEARN_SIGN_IN_PATHS.code, body, { headers: X_ECMS }));
  }

  /* ------------------------------------------------------------------ the identity */

  me(): Promise<LearnMe> {
    return this.call<LearnMe>('GET', LEARN_PATHS.me);
  }

  acceptNotice(version: number): Promise<LearnMe> {
    return this.call<LearnMe>('POST', LEARN_PATHS.notice, { version });
  }

  /** «تغيير الرقم السري» (a code identity): 204 */
  changePin(body: PortalPinChangeRequest): Promise<void> {
    return this.call<void>('POST', LEARN_SIGN_IN_PATHS.pin, body);
  }

  /* ------------------------------------------------------------------ the study scope */

  courses(id: number): Promise<LearnCoursesResponse> {
    return this.call<LearnCoursesResponse>('GET', LEARN_PATHS.student(id).courses);
  }

  course(id: number, courseId: number): Promise<LearnCourseView> {
    return this.call<LearnCourseView>('GET', LEARN_PATHS.student(id).course(courseId));
  }

  lesson(id: number, lessonId: number): Promise<LearnLessonView> {
    return this.call<LearnLessonView>('GET', LEARN_PATHS.student(id).lesson(lessonId));
  }

  /** a 5-minute link to the lesson's PDF: the page opens it as a page of its own, never fetches it */
  pdf(id: number, lessonId: number): Promise<LrnFileLink> {
    return this.call<LrnFileLink>('GET', LEARN_PATHS.student(id).pdf(lessonId));
  }

  progress(id: number, lessonId: number, body: LearnProgressRequest): Promise<void> {
    return this.call<void>('POST', LEARN_PATHS.student(id).progress(lessonId), body);
  }

  quiz(id: number, quizId: number): Promise<QuizIntro> {
    return this.call<QuizIntro>('GET', LEARN_PATHS.student(id).quiz(quizId));
  }

  /** «بدء الاختبار» / «متابعة المحاولة»: the attempt in progress, or a new one */
  start(id: number, quizId: number): Promise<AttemptView> {
    return this.call<AttemptView>('POST', LEARN_PATHS.student(id).attempts(quizId), {});
  }

  attempt(id: number, attemptId: number): Promise<AttemptView> {
    return this.call<AttemptView>('GET', LEARN_PATHS.student(id).attempt(attemptId));
  }

  saveAnswers(id: number, attemptId: number, body: AttemptAnswersRequest): Promise<AttemptSaved> {
    return this.call<AttemptSaved>('PUT', LEARN_PATHS.student(id).answers(attemptId), body);
  }

  next(id: number, attemptId: number, body: AttemptNextRequest): Promise<AttemptView> {
    return this.call<AttemptView>('POST', LEARN_PATHS.student(id).next(attemptId), body);
  }

  submit(id: number, attemptId: number): Promise<AttemptResult> {
    return this.call<AttemptResult>('POST', LEARN_PATHS.student(id).submit(attemptId), {});
  }

  review(id: number, attemptId: number): Promise<AttemptReview> {
    return this.call<AttemptReview>('GET', LEARN_PATHS.student(id).review(attemptId));
  }

  /* ------------------------------------------------------------------ protected video (Phase 9b: video-core's routes, W4's player) */

  /** «تشغيل»: a playback session (PlayStart: the ticketed master playlist, the watermark, the beat rhythm) */
  playStart(id: number, lessonId: number, body: PlayStartRequest): Promise<PlayStart> {
    return this.call<PlayStart>('POST', LEARN_PATHS.student(id).play(lessonId), body);
  }

  playBeat(sid: string, body: PlayBeat): Promise<PlayBeatAnswer> {
    return this.call<PlayBeatAnswer>('POST', LEARN_PATHS.playBeat(sid), body);
  }

  /** the session's end (the page may be going away: a keepalive write) */
  playEnd(sid: string, pos: number): void {
    this.keepalive('POST', LEARN_PATHS.playEnd(sid), { pos: Math.max(0, Math.floor(pos)) });
  }

  /** the token of the last call, for hls.js's same-origin playlist / key requests (optional there: they are ticketed) */
  bearer(): string | null {
    return this.session.state() === 'in' ? this.lastToken : null;
  }

  /** the FOLLOW scope (the guardian's tab) */
  summary(id: number): Promise<LearnSummary> {
    return this.call<LearnSummary>('GET', LEARN_PATHS.student(id).summary);
  }

  /**
   * The page is going away (pagehide, a closed tab): one last write that outlives it (`fetch` keepalive, the token
   * of the last call, no refresh and no retry). Best effort: the regular saves already carried everything older.
   */
  keepalive(method: 'POST' | 'PUT', url: string, body: unknown): void {
    const token = this.session.state() === 'in' ? this.lastToken : null;
    if (!token || typeof fetch !== 'function') return;
    try {
      void fetch(url, {
        method, keepalive: true, credentials: 'same-origin', body: JSON.stringify(body),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...X_ECMS },
      }).catch(() => undefined);
    } catch {
      /* a body over the keepalive quota: nothing more to do */
    }
  }

  /* ------------------------------------------------------------------ the session's calls (PortalApi.call) */

  private async call<T>(method: Method, url: string, body?: unknown): Promise<T> {
    const send = (token: string) => {
      this.lastToken = token;
      return firstValueFrom(this.http.request<T>(method, url, {
        body, headers: { Authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : X_ECMS) },
      }));
    };
    const first = await this.session.accessToken();
    try {
      return await send(first);
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) throw e;
      if (e.status === 403 && errorCode(e) === 'learn_notice_required') this.onNoticeRequired?.();
      if (e.status !== 401) throw e;
      const code = errorCode(e);
      if (code === 'portal_no_access' || code === 'portal_revoked') {
        this.session.end(code);
        throw e;
      }
      const fresh = await this.session.refresh();
      try {
        return await send(fresh);
      } catch (again) {
        if (again instanceof HttpErrorResponse && again.status === 401) this.session.end(endReason(again));
        throw again;
      }
    }
  }
}
