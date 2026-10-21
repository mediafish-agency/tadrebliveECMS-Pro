/**
 * OWNER: L-W2. A stand-in for the staff «التعلّم» API (LEARNING_PATHS, @ecms/shared learning/dto.ts) in the browser,
 * through Playwright's request routing — like e2e/portal-api-mock.ts for Phase 4: the learning-staff* suites run their
 * flows before L-A3 (authoring) and L-Q1 (quizzes) land, against the same DTOs, statuses and error codes. It is NOT the
 * API: with `E2E_LRN_LIVE=1` the suites skip it and talk to the real one. The rest of the app (the boot, the session,
 * the shell, the engine) is the real local API. State lives in memory per page context.
 *
 * What it keeps to (the contract as the routes' comments state it): rowVersion on PATCH (409 learn_stale), the publish
 * checks (422 learn_publish_blocked {checks}), a teacher-limited user sees only their own courses / quizzes and never
 * money rules (masked), content checks (checkLrnDoc + a crude LaTeX brace check), PDF uploads through a presigned PUT
 * (to a fake bucket URL answered here), images (multipart → variants), quizzes with items and publication, attempts, the
 * print DTO (forms A / B via the shared seededShuffle), the student tab and the PIN shown once.
 */
import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  LEARNING_PATHS, PRINT_FORM_SEEDS, ANSWER_LETTERS, DEFAULT_QUIZ_SETTINGS, DEFAULT_LRN_SETTINGS, checkLrnDoc, docPreview, mulberry32, seededShuffle,
  type L, type LrnAccessRuleDto, type LrnAccessRuleInput, type LrnBankDto, type LrnCourseDto, type LrnCourseRow, type LrnDoc, type LrnLessonDto,
  type LrnMediaDto, type LrnPublishCheck, type LrnQuestionDto, type LrnQuestionRow, type LrnQuestionWrite, type LrnQuizDto, type LrnQuizItemDto,
  type LrnQuizRow, type LrnSettingsDto, type LrnStudentTabDto, type LrnUnitDto, type LrnUsageDto, type LrnAttemptRow, type LrnAttemptDetailDto,
} from '@ecms/shared';

export interface LrnMockUser {
  /** the teacher id of a teacher-limited user (null = center-wide staff) */
  teacherId: number | null;
  canSeeMoney: boolean;
}

export interface LrnMockOptions {
  origin: string;
  user?: LrnMockUser;
  teachers?: { id: number; name: string }[];
}

const now = (): string => new Date().toISOString();
const emptyDoc = (): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph' }] });

export class LearningStaffMock {
  user: LrnMockUser;
  readonly courses = new Map<number, LrnCourseDto>();
  readonly lessons = new Map<number, LrnLessonDto>();
  readonly media = new Map<number, LrnMediaDto>();
  readonly banks = new Map<number, LrnBankDto>();
  readonly questions = new Map<number, LrnQuestionDto>();
  readonly quizzes = new Map<number, LrnQuizDto>();
  readonly access = new Map<number, LrnAccessRuleDto[]>();
  readonly attempts = new Map<number, LrnAttemptDetailDto>();
  readonly credentials = new Map<number, { state: 'active' | 'disabled'; issuedAt: string }>();
  settings: LrnSettingsDto = {
    ...DEFAULT_LRN_SETTINGS,
    availability: { platform: true, video: false, portalOpen: true, processorAddendum: { current: 1, accepted: null, acceptedAt: null } },
    updatedAt: now(),
  };
  /** every request the app made (method + path), for assertions */
  readonly calls: string[] = [];
  private seq = 100;
  private readonly teachers: { id: number; name: string }[];

  constructor(private readonly opts: LrnMockOptions) {
    this.user = opts.user ?? { teacherId: null, canSeeMoney: true };
    this.teachers = opts.teachers ?? [{ id: 1, name: 'أ. سامح عادل' }, { id: 2, name: 'أ. منى فؤاد' }];
  }

  nextId(): number {
    return ++this.seq;
  }

  /* ------------------------------------------------------------------ seeds */

  addCourse(title: L, teacherId: number | null = null, extra: Partial<LrnCourseDto> = {}): LrnCourseDto {
    const id = this.nextId();
    const teacher = teacherId === null ? null : (this.teachers.find((t) => t.id === teacherId) ?? { id: teacherId, name: `T${teacherId}` });
    const c: LrnCourseDto = {
      id, slug: `course-${id}`, title, status: 'draft', visibility: 'portal', teacher, subject: null, grade: null, coverUrl: null, lessons: 0, publishedLessons: 0,
      learners: 0, updatedAt: now(), publishedAt: null, summary: { ar: '', en: '' }, description: null, coverMediaId: null,
      settings: { sequential: false, completionPct: null, priceText: null }, sort: id, rowVersion: 1, units: [], docMedia: {}, ...extra,
    };
    this.courses.set(id, c);
    this.access.set(id, []);
    return c;
  }

  addUnit(courseId: number, title: L): LrnUnitDto {
    const c = this.courses.get(courseId)!;
    const u: LrnUnitDto = { id: this.nextId(), courseId, title, sort: c.units.length + 1, release: { type: 'now' }, lessons: [] };
    c.units.push(u);
    c.rowVersion++;
    return u;
  }

  addLesson(unitId: number, kind: LrnLessonDto['kind'], title: L, extra: Partial<LrnLessonDto> = {}): LrnLessonDto {
    const unit = [...this.courses.values()].flatMap((c) => c.units).find((u) => u.id === unitId)!;
    const id = this.nextId();
    const l: LrnLessonDto = {
      id, unitId, kind, title, status: 'draft', durationSec: null, freePreview: false, lessonNo: null, sort: unit.lessons.length + 1, mediaStatus: null,
      docMedia: {}, courseId: unit.courseId, body: kind === 'text' ? emptyDoc() : null, mediaId: null, media: null, youtubeId: null, quizId: null,
      protection: 'standard', allowDownload: false, maxViews: null, release: { type: 'now' }, rowVersion: 1, updatedAt: now(), ...extra,
    };
    this.lessons.set(id, l);
    this.syncCourse(unit.courseId);
    return l;
  }

  addBank(title: L, teacherId: number | null = null): LrnBankDto {
    const b: LrnBankDto = { id: this.nextId(), title, teacher: teacherId ? (this.teachers.find((t) => t.id === teacherId) ?? null) : null, subjectId: null, gradeId: null, shared: false, archived: false, questionCount: 0 };
    this.banks.set(b.id, b);
    return b;
  }

  addQuestion(w: LrnQuestionWrite, status: LrnQuestionDto['status'] = 'active'): LrnQuestionDto {
    const id = this.nextId();
    const q: LrnQuestionDto = {
      docMedia: {}, id, bankId: w.bankId, type: w.type, status, gradeId: w.gradeId ?? null, subjectId: w.subjectId ?? null, unitLabel: w.unitLabel ?? null,
      lessonLabel: w.lessonLabel ?? null, tags: w.tags ?? [], difficulty: w.difficulty ?? null,
      current: { id: this.nextId(), versionNo: 1, stem: w.stem, choices: w.choices, answer: w.answer, explanation: w.explanation ?? null, points: w.points, scoring: w.scoring ?? { mode: 'all_or_nothing' }, createdAt: now() },
      history: [], usedBy: 0,
    };
    q.history = [{ id: q.current.id, versionNo: 1, createdAt: q.current.createdAt }];
    this.questions.set(id, q);
    this.banks.get(w.bankId)!.questionCount++;
    return q;
  }

  /** a course's derived counts and its units' lesson rows */
  private syncCourse(courseId: number): void {
    const c = this.courses.get(courseId);
    if (!c) return;
    for (const u of c.units) {
      u.lessons = [...this.lessons.values()].filter((l) => l.unitId === u.id).sort((a, b) => a.sort - b.sort).map((l) => ({
        id: l.id, unitId: l.unitId, kind: l.kind, title: l.title, status: l.status, durationSec: l.durationSec, freePreview: l.freePreview,
        lessonNo: l.lessonNo, sort: l.sort, mediaStatus: l.media?.status ?? null,
      }));
    }
    const all = c.units.flatMap((u) => u.lessons);
    c.lessons = all.length;
    c.publishedLessons = all.filter((l) => l.status === 'published').length;
  }

  private row(c: LrnCourseDto): LrnCourseRow & { units: number } {
    const { summary: _s, description: _d, coverMediaId: _c, settings: _st, sort: _so, rowVersion: _r, units, docMedia: _m, ...rest } = c;
    return { ...rest, units: units.length };
  }

  private visibleToUser(teacherId: number | null | undefined): boolean {
    return this.user.teacherId === null || teacherId === this.user.teacherId;
  }

  private quizRow(q: LrnQuizDto): LrnQuizRow {
    return { id: q.id, title: q.title, status: q.status, courseId: q.courseId, teacher: q.teacher, items: q.items.length, attempts: q.attempts, publishedAt: q.publication?.publishedAt ?? null };
  }

  private questionRow(q: LrnQuestionDto): LrnQuestionRow {
    return {
      id: q.id, bankId: q.bankId, type: q.type, status: q.status, difficulty: q.difficulty, tags: q.tags, unitLabel: q.unitLabel, lessonLabel: q.lessonLabel,
      stemPreview: docPreview(q.current.stem), versionNo: q.current.versionNo, usedBy: q.usedBy, updatedAt: q.current.createdAt,
    };
  }

  /* ------------------------------------------------------------------ the router */

  async install(target: Page | BrowserContext): Promise<void> {
    await target.route(`${this.opts.origin}/api/learning/**`, (route) => this.handle(route));
    // the fake bucket of presigned PUTs
    await target.route('https://lrn-bucket.example/**', (route) => route.fulfill({ status: 200, body: '' }));
  }

  private json(route: Route, status: number, body?: unknown): Promise<void> {
    return route.fulfill({ status, contentType: 'application/json', body: body === undefined ? '' : JSON.stringify(body) });
  }

  private err(route: Route, status: number, code: string, details?: unknown): Promise<void> {
    return this.json(route, status, { code, message: { ar: code, en: code }, ...(details ? { details } : {}) });
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    this.calls.push(`${method} ${path}`);
    const body = (): Record<string, unknown> => {
      try {
        return (req.postDataJSON() ?? {}) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    const id = (re: RegExp): number => Number(re.exec(path)?.[1]);

    /* settings, usage */
    if (path === LEARNING_PATHS.settings) {
      if (method === 'PUT') {
        const w = body() as Partial<LrnSettingsDto>;
        if (w.enabled && !this.settings.availability.processorAddendum.accepted) return this.err(route, 409, 'learn_processor_notice_required');
        this.settings = { ...this.settings, ...w, availability: this.settings.availability, updatedAt: now() };
      }
      return this.json(route, 200, this.settings);
    }
    if (path === LEARNING_PATHS.acceptNotice) {
      this.settings.availability.processorAddendum = { current: 1, accepted: 1, acceptedAt: now() };
      return this.json(route, 200, this.settings);
    }
    if (path === LEARNING_PATHS.usage) {
      const used = [...this.media.values()].reduce((s, m) => s + m.quotaBytes, 0);
      const usage: LrnUsageDto = {
        storage: { used, reserved: 0, limit: 5 * 1024 ** 3, source: 'default' }, bandwidth: { used: 0, limit: 100 * 1024 ** 3, source: 'default' },
        transcodeMinutes: { used: 0, limit: 1200, source: 'plan' }, queue: { items: 0, etaSec: null },
      };
      return this.json(route, 200, usage);
    }

    /* courses */
    if (path === LEARNING_PATHS.courses) {
      if (method === 'POST') {
        const w = body() as { title: L; teacherId?: number | null; summary?: L; visibility?: LrnCourseDto['visibility'] };
        const teacherId = this.user.teacherId ?? w.teacherId ?? null;
        const c = this.addCourse(w.title, teacherId, { summary: w.summary ?? { ar: '', en: '' }, visibility: w.visibility ?? 'portal' });
        return this.json(route, 201, c);
      }
      const status = url.searchParams.get('status');
      const q = url.searchParams.get('q')?.trim();
      const rows = [...this.courses.values()]
        .filter((c) => this.visibleToUser(c.teacher?.id ?? null) && (!status || c.status === status) && (!q || c.title.ar.includes(q) || c.title.en.includes(q)))
        .map((c) => this.row(c));
      return this.json(route, 200, rows);
    }
    let m = /^\/api\/learning\/courses\/(\d+)$/.exec(path);
    if (m) {
      const c = this.courses.get(Number(m[1]));
      if (!c || !this.visibleToUser(c.teacher?.id ?? null)) return this.err(route, 404, 'learn_not_found');
      if (method === 'PATCH') {
        const p = body() as Partial<LrnCourseDto> & { rowVersion: number; teacherId?: number | null };
        if (p.rowVersion !== c.rowVersion) return this.err(route, 409, 'learn_stale');
        const { rowVersion: _r, teacherId, settings, ...rest } = p;
        Object.assign(c, rest);
        if (settings) c.settings = { ...c.settings, ...settings };
        if (teacherId !== undefined && this.user.teacherId === null) c.teacher = teacherId === null ? null : (this.teachers.find((t) => t.id === teacherId) ?? null);
        c.rowVersion++;
        c.updatedAt = now();
      }
      if (method === 'DELETE') {
        c.status = 'archived';
        return this.json(route, 204);
      }
      this.syncCourse(c.id);
      return this.json(route, 200, c);
    }
    m = /^\/api\/learning\/courses\/(\d+)\/(publish|unpublish|outline|units|access|learners|analytics)$/.exec(path);
    if (m) {
      const c = this.courses.get(Number(m[1]));
      if (!c) return this.err(route, 404, 'learn_not_found');
      const action = m[2];
      if (action === 'publish') {
        this.syncCourse(c.id);
        const checks: LrnPublishCheck[] = [];
        if (!c.publishedLessons) checks.push({ code: 'no_published_lesson', target: { kind: 'course', id: c.id } });
        if (c.visibility === 'public' && !c.summary.ar.trim()) checks.push({ code: 'public_needs_summary', target: { kind: 'course', id: c.id } });
        if (checks.length) return this.err(route, 422, 'learn_publish_blocked', { checks });
        c.status = 'published';
        c.publishedAt = now();
        c.rowVersion++;
        return this.json(route, 200, c);
      }
      if (action === 'unpublish') {
        c.status = 'draft';
        c.rowVersion++;
        return this.json(route, 200, c);
      }
      if (action === 'outline') {
        const w = body() as { rowVersion: number; units: { id?: number; title: L; lessons: number[] }[] };
        if (w.rowVersion !== c.rowVersion) return this.err(route, 409, 'learn_stale');
        const units: LrnUnitDto[] = [];
        w.units.forEach((u, i) => {
          const existing = c.units.find((x) => x.id === u.id);
          const unit: LrnUnitDto = existing ? { ...existing, title: u.title, sort: i + 1 } : { id: this.nextId(), courseId: c.id, title: u.title, sort: i + 1, release: { type: 'now' }, lessons: [] };
          u.lessons.forEach((lid, j) => {
            const l = this.lessons.get(lid);
            if (l) Object.assign(l, { unitId: unit.id, sort: j + 1 });
          });
          units.push(unit);
        });
        c.units = units;
        c.rowVersion++;
        this.syncCourse(c.id);
        return this.json(route, 200, c);
      }
      if (action === 'units') {
        const w = body() as { title: L };
        const u = this.addUnit(c.id, w.title ?? { ar: 'وحدة', en: '' });
        return this.json(route, 201, u);
      }
      if (action === 'access') {
        let rules = this.access.get(c.id) ?? [];
        if (method === 'PUT') {
          const w = body() as { rules: LrnAccessRuleInput[] };
          if (!this.user.canSeeMoney && w.rules.some((r) => (r.kind === 'paid_month' || r.kind === 'paid_full') && !rules.find((x) => x.id === r.id))) {
            return this.err(route, 403, 'learn_money_rule_forbidden');
          }
          const masked = rules.filter((r) => r.masked);
          rules = [...masked, ...w.rules.filter((r) => !masked.find((x) => x.id === r.id)).map((r) => ({ ...r, id: r.id ?? this.nextId(), masked: false }))];
          this.access.set(c.id, rules);
        }
        const shown = rules.map((r) => (!this.user.canSeeMoney && (r.kind === 'paid_month' || r.kind === 'paid_full')
          ? { ...r, scope: null, groupId: null, teacherId: null, subjectId: null, gradeId: null, periodMonth: null, masked: true } : r));
        const matching = rules.filter((r) => r.active).reduce((n, r) => n + (r.kind === 'all_students' ? 50 : r.kind === 'grade' ? 20 : 12), 0);
        return this.json(route, 200, { rules: shown, matching });
      }
      if (action === 'learners') {
        return this.json(route, 200, {
          rows: [{ studentId: 1, code: 'ST00001', name: 'يوسف أحمد', group: 'رياضيات (أ)', sources: [this.user.canSeeMoney ? 'paid_month' : 'allowed'], progressPct: 40, lastActivityAt: now() }],
          total: 1, page: 1,
        });
      }
      return this.json(route, 200, {
        learners: 1, lessons: c.units.flatMap((u) => u.lessons).map((l) => ({ lessonId: l.id, title: l.title, kind: l.kind, started: 1, completed: 0, avgWatchPct: null })), quizzes: [],
      });
    }
    m = /^\/api\/learning\/units\/(\d+)(?:\/lessons)?$/.exec(path);
    if (m) {
      const unitId = Number(m[1]);
      if (path.endsWith('/lessons')) {
        const w = body() as { kind: LrnLessonDto['kind']; title: L };
        const l = this.addLesson(unitId, w.kind, w.title);
        return this.json(route, 201, l);
      }
      const c = [...this.courses.values()].find((x) => x.units.some((u) => u.id === unitId));
      const u = c?.units.find((x) => x.id === unitId);
      if (!c || !u) return this.err(route, 404, 'learn_not_found');
      if (method === 'DELETE') {
        if (u.lessons.length) return this.err(route, 409, 'learn_unit_not_empty');
        c.units = c.units.filter((x) => x.id !== unitId);
        c.rowVersion++;
        return this.json(route, 204);
      }
      Object.assign(u, body());
      c.rowVersion++;
      return this.json(route, 200, u);
    }

    /* lessons */
    m = /^\/api\/learning\/lessons\/(\d+)(?:\/(publish|unpublish))?$/.exec(path);
    if (m) {
      const l = this.lessons.get(Number(m[1]));
      if (!l) return this.err(route, 404, 'learn_not_found');
      if (m[2] === 'publish') {
        const checks: LrnPublishCheck[] = [];
        if (l.kind === 'quiz' && (!l.quizId || this.quizzes.get(l.quizId)?.status !== 'published')) checks.push({ code: 'quiz_not_published', target: { kind: 'lesson', id: l.id } });
        if (l.kind === 'text' && l.body && !checkLrnDoc(l.body, 'lessonBody').ok) checks.push({ code: 'content_invalid', target: { kind: 'lesson', id: l.id } });
        if (checks.length) return this.err(route, 422, 'learn_publish_blocked', { checks });
        l.status = 'published';
      } else if (m[2] === 'unpublish') {
        l.status = 'draft';
      } else if (method === 'PATCH') {
        const p = body() as Partial<LrnLessonDto> & { rowVersion: number };
        if (p.rowVersion !== l.rowVersion) return this.err(route, 409, 'learn_stale');
        const { rowVersion: _r, ...rest } = p;
        Object.assign(l, rest);
        if (rest.mediaId !== undefined) l.media = rest.mediaId ? (this.media.get(rest.mediaId) ?? null) : null;
      } else if (method === 'DELETE') {
        this.lessons.delete(l.id);
        this.syncCourse(l.courseId);
        return this.json(route, 204);
      }
      if (method !== 'GET') {
        l.rowVersion++;
        l.updatedAt = now();
      }
      this.syncCourse(l.courseId);
      return this.json(route, 200, l);
    }
    if (path === LEARNING_PATHS.contentCheck) {
      const w = body() as { doc: unknown; kind: 'lessonBody' };
      const c = checkLrnDoc(w.doc, w.kind);
      if (!c.ok) return this.json(route, 200, { ok: false, issues: c.issues });
      const bad = JSON.stringify(w.doc).match(/"latex":"((?:[^"\\]|\\.)*)"/g)?.find((s) => (s.match(/\{/g)?.length ?? 0) !== (s.match(/\}/g)?.length ?? 0));
      return this.json(route, 200, bad ? { ok: false, issues: [{ path: 'content', code: 'latex_invalid', message: 'unbalanced braces' }] } : { ok: true, issues: [] });
    }

    /* files */
    if (path === LEARNING_PATHS.uploads) {
      const w = body() as { kind: 'pdf' | 'video'; name: string; bytes: number; mime: string };
      if (w.kind === 'video') return this.err(route, 409, 'learn_video_off');
      const mid = this.nextId();
      this.media.set(mid, {
        id: mid, kind: 'pdf', status: 'uploading', title: w.name, mime: w.mime, bytes: w.bytes, quotaBytes: w.bytes, durationSec: null, width: null, height: null,
        progress: null, stage: null, queuePosition: null, etaSec: null, failure: null, thumbUrl: null, variants: null, usedBy: 0, ownerTeacher: null, createdAt: now(), readyAt: null,
      });
      return this.json(route, 201, { mediaId: mid, mode: 'single', url: `https://lrn-bucket.example/doc/t1/${mid}/x.pdf?sig=1`, headers: { 'Content-Type': 'application/pdf' } });
    }
    m = /^\/api\/learning\/uploads\/(\d+)\/complete$/.exec(path);
    if (m) {
      const md = this.media.get(Number(m[1]))!;
      Object.assign(md, { status: 'ready', readyAt: now() });
      return this.json(route, 200, md);
    }
    m = /^\/api\/learning\/uploads\/(\d+)$/.exec(path);
    if (m) {
      this.media.delete(Number(m[1]));
      return this.json(route, 204);
    }
    if (path === LEARNING_PATHS.images) {
      const mid = this.nextId();
      const variants = [{ w: 640, path: `/files/t1/lrn/aa/img${mid}-640.webp` }];
      this.media.set(mid, {
        id: mid, kind: 'image', status: 'ready', title: 'صورة', mime: 'image/webp', bytes: 1000, quotaBytes: 1000, durationSec: null, width: 640, height: 400,
        progress: null, stage: null, queuePosition: null, etaSec: null, failure: null, thumbUrl: variants[0]!.path, variants, usedBy: 0, ownerTeacher: null, createdAt: now(), readyAt: now(),
      });
      return this.json(route, 201, this.media.get(mid));
    }
    if (path === LEARNING_PATHS.media) {
      const kind = url.searchParams.get('kind');
      return this.json(route, 200, { items: [...this.media.values()].filter((x) => !kind || x.kind === kind), next: null });
    }
    m = /^\/api\/learning\/media\/(\d+)(?:\/(file))?$/.exec(path);
    if (m) {
      const md = this.media.get(Number(m[1]));
      if (!md) return this.err(route, 404, 'learn_not_found');
      if (m[2] === 'file') return this.json(route, 200, { url: `https://lrn-bucket.example/doc/t1/${md.id}/x.pdf?get=1`, expiresAt: now(), disposition: 'inline' });
      if (method === 'DELETE') {
        if ([...this.lessons.values()].some((l) => l.mediaId === md.id)) return this.err(route, 409, 'learn_media_in_use');
        this.media.delete(md.id);
        return this.json(route, 204);
      }
      if (method === 'PATCH') Object.assign(md, body());
      return this.json(route, 200, md);
    }

    /* bank */
    if (path === LEARNING_PATHS.banks) {
      if (method === 'POST') {
        const w = body() as { title: L };
        return this.json(route, 201, this.addBank(w.title, this.user.teacherId));
      }
      return this.json(route, 200, [...this.banks.values()].filter((b) => this.visibleToUser(b.teacher?.id ?? null) || b.shared));
    }
    m = /^\/api\/learning\/banks\/(\d+)$/.exec(path);
    if (m) {
      const b = this.banks.get(Number(m[1]))!;
      Object.assign(b, body());
      return this.json(route, 200, b);
    }
    if (path === LEARNING_PATHS.questions) {
      if (method === 'POST') {
        const w = body() as unknown as LrnQuestionWrite;
        const q = this.addQuestion(w, 'active');
        return this.json(route, 201, { question: q, usedBy: 0, duplicateOf: null });
      }
      const bankId = Number(url.searchParams.get('bankId')) || null;
      const q = url.searchParams.get('q')?.trim();
      const type = url.searchParams.get('type');
      const rows = [...this.questions.values()].filter((x) => (!bankId || x.bankId === bankId) && (!type || x.type === type) && (!q || docPreview(x.current.stem).includes(q))).map((x) => this.questionRow(x));
      return this.json(route, 200, { rows, next: null });
    }
    m = /^\/api\/learning\/questions\/(\d+)(?:\/(retire|activate))?$/.exec(path);
    if (m) {
      const q = this.questions.get(Number(m[1]));
      if (!q) return this.err(route, 404, 'learn_not_found');
      if (m[2]) {
        q.status = m[2] === 'retire' ? 'retired' : 'active';
        return this.json(route, 200, q);
      }
      if (method === 'PATCH') {
        const w = body() as unknown as LrnQuestionWrite;
        const vid = this.nextId();
        q.current = { id: vid, versionNo: q.current.versionNo + 1, stem: w.stem, choices: w.choices, answer: w.answer, explanation: w.explanation ?? null, points: w.points, scoring: w.scoring ?? q.current.scoring, createdAt: now() };
        q.history.unshift({ id: vid, versionNo: q.current.versionNo, createdAt: q.current.createdAt });
        Object.assign(q, { type: w.type, tags: w.tags ?? q.tags, difficulty: w.difficulty ?? q.difficulty, bankId: w.bankId, unitLabel: w.unitLabel ?? null, lessonLabel: w.lessonLabel ?? null });
        return this.json(route, 200, { question: q, usedBy: q.usedBy, duplicateOf: null });
      }
      return this.json(route, 200, q);
    }

    /* quizzes */
    if (path === LEARNING_PATHS.quizzes) {
      if (method === 'POST') {
        const w = body() as { title?: L; courseId?: number | null };
        const qid = this.nextId();
        const teacher = this.user.teacherId ? (this.teachers.find((t) => t.id === this.user.teacherId) ?? null) : null;
        const quiz: LrnQuizDto = {
          docMedia: {}, id: qid, courseId: w.courseId ?? null, teacher, title: w.title ?? { ar: 'اختبار', en: '' }, instructions: null, status: 'draft',
          settings: { ...DEFAULT_QUIZ_SETTINGS }, items: [], publication: null, examLinks: [], attempts: 0, rowVersion: 1,
        };
        this.quizzes.set(qid, quiz);
        return this.json(route, 201, quiz);
      }
      const courseId = Number(url.searchParams.get('courseId')) || null;
      return this.json(route, 200, [...this.quizzes.values()].filter((q) => this.visibleToUser(q.teacher?.id ?? null) && (!courseId || q.courseId === courseId)).map((q) => this.quizRow(q)));
    }
    m = /^\/api\/learning\/quizzes\/(\d+)(?:\/(publish|close|attempts|print|exams))?$/.exec(path);
    if (m) {
      const quiz = this.quizzes.get(Number(m[1]));
      if (!quiz) return this.err(route, 404, 'learn_not_found');
      const action = m[2];
      if (action === 'publish') {
        if (!quiz.items.length) return this.err(route, 422, 'learn_quiz_empty');
        const total = quiz.items.reduce((s, it) => s + (it.points ?? 1) * (it.kind === 'pool' ? it.pool.count : 1), 0);
        quiz.status = 'published';
        quiz.publication = { id: this.nextId(), versionNo: (quiz.publication?.versionNo ?? 0) + 1, publishedAt: now(), totalPoints: total };
        return this.json(route, 200, quiz);
      }
      if (action === 'close') {
        quiz.status = 'closed';
        return this.json(route, 200, quiz);
      }
      if (action === 'attempts') return this.json(route, 200, [...this.attempts.values()].filter((a) => a.quizId === quiz.id).map(({ items: _i, quizId: _q, ...row }) => row as LrnAttemptRow));
      if (action === 'print') {
        const form = (url.searchParams.get('form') === 'B' ? 'B' : 'A') as 'A' | 'B';
        const rand = mulberry32(PRINT_FORM_SEEDS[form]);
        const qs = quiz.items.filter((it): it is Extract<LrnQuizItemDto, { kind: 'question' }> => it.kind === 'question').map((it) => this.questions.get(it.questionId)!).filter(Boolean);
        const order = seededShuffle(qs, rand);
        const items = order.map((q, i) => {
          const choices = seededShuffle(q.current.choices, rand, (c) => c.pinned);
          return { no: i + 1, type: q.type, stem: q.current.stem, choices: choices.map((c, j) => ({ letter: ANSWER_LETTERS.ar[j] ?? String(j + 1), doc: c.doc, id: c.id })), points: q.current.points, answer: q.current.answer };
        });
        return this.json(route, 200, {
          docMedia: {}, center: { name: { ar: 'مركز النور التعليمي', en: 'Al Nour Center' }, logoUrl: null },
          quiz: { id: quiz.id, title: quiz.title, instructions: quiz.instructions, timeLimitSec: quiz.settings.timeLimitSec, totalPoints: quiz.publication?.totalPoints ?? 0 },
          form,
          items: items.map(({ answer: _a, choices, ...rest }) => ({ ...rest, choices: choices.map(({ id: _id, ...c }) => c) })),
          answerKey: url.searchParams.get('key') === '1'
            ? items.map((it) => ({ no: it.no, letters: it.choices.filter((c) => 'correct' in it.answer && it.answer.correct.includes(c.id)).map((c) => c.letter) }))
            : null,
        });
      }
      if (method === 'PATCH') {
        const w = body() as Partial<LrnQuizDto> & { rowVersion?: number; items?: { kind: string; questionId?: number; pool?: unknown; points?: number | null }[] };
        if (w.rowVersion !== undefined && w.rowVersion !== quiz.rowVersion) return this.err(route, 409, 'learn_stale');
        if (w.title) quiz.title = w.title;
        if (w.instructions !== undefined) quiz.instructions = w.instructions;
        if (w.settings) quiz.settings = { ...quiz.settings, ...w.settings };
        if (w.items) {
          quiz.items = w.items.map((it) => {
            if (it.kind === 'question') {
              const q = this.questions.get(it.questionId!)!;
              return { kind: 'question', questionId: q.id, points: it.points ?? null, type: q.type, stemPreview: docPreview(q.current.stem), status: q.status };
            }
            const pool = it.pool as { bankIds: number[]; count: number };
            const candidates = [...this.questions.values()].filter((q) => pool.bankIds.includes(q.bankId) && q.status === 'active').length;
            return { kind: 'pool', pool: pool as never, points: it.points ?? null, candidates };
          });
        }
        if (quiz.status === 'published') quiz.status = 'draft';
        quiz.rowVersion++;
      }
      return this.json(route, 200, quiz);
    }
    m = /^\/api\/learning\/attempts\/(\d+)(?:\/(void|reopen|grade))?$/.exec(path);
    if (m) {
      const a = this.attempts.get(Number(m[1]));
      if (!a) return this.err(route, 404, 'learn_not_found');
      if (m[2] === 'void') a.status = 'void';
      return this.json(route, 200, a);
    }

    /* the student tab and credentials */
    m = /^\/api\/learning\/students\/(\d+)(?:\/(credential|devices))?$/.exec(path);
    if (m) {
      const sid = Number(m[1]);
      if (m[2] === 'credential') {
        if (method === 'DELETE') {
          this.credentials.set(sid, { state: 'disabled', issuedAt: this.credentials.get(sid)?.issuedAt ?? now() });
          return this.json(route, 204);
        }
        this.credentials.set(sid, { state: 'active', issuedAt: now() });
        return this.json(route, 200, { code: `ST${String(sid).padStart(5, '0')}`, pin: '482915', loginUrl: `${this.opts.origin}/portal/login?code=ST${String(sid).padStart(5, '0')}` });
      }
      if (m[2] === 'devices') return this.json(route, 204);
      const cred = this.credentials.get(sid);
      const tab: LrnStudentTabDto = {
        studentId: sid,
        courses: [...this.courses.values()].filter((c) => c.status === 'published').map((c) => ({ courseId: c.id, title: c.title, sources: ['group'], progressPct: 25, lastActivityAt: now() })),
        attempts: [], devices: [],
        credential: { state: cred?.state ?? 'none', issuedAt: cred?.issuedAt ?? null, lastUsedAt: null },
      };
      return this.json(route, 200, tab);
    }

    return this.err(route, 404, 'learn_not_found');
  }
}

/** A question writer: an mcq_single with Arabic choices. */
export function mcq(bankId: number, stem: string, choices: string[], correct: number, extra: Partial<LrnQuestionWrite> = {}): LrnQuestionWrite {
  const doc = (t: string): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
  return {
    bankId, type: 'mcq_single', stem: doc(stem), choices: choices.map((c, i) => ({ id: `c${i + 1}`, doc: doc(c), pinned: false })), answer: { correct: [`c${correct + 1}`] },
    points: 1, ...extra,
  };
}
