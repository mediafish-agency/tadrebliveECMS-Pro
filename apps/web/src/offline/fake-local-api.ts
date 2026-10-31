import { Injectable } from '@angular/core';
import {
  API, type AttendanceStatus, type BootResponse, type CheckInRequest, type CheckInResponse, type CollectPaymentRequest, type CollectPaymentResponse,
  type CurrentShift, type PosCandidate, type PosLookupResponse, type PosSession, type PosStudentCard, type ReceiptData, type SessionUser,
  type ShiftDto, type ShiftOpenRequest,
} from '@ecms/shared';
import { LocalApi, type LocalRequest, type LocalResponse } from './local-api';

/** O0's stand-in for the shell's store: a basic reception flow on canned, fictitious data. It proves the page, not the data. */
export const FAKE_BOOT: BootResponse = {
  kind: 'tenant',
  platformHost: 'ecms.tadreb.live',
  tenant: { id: 1, slug: 'demo', nameAr: 'مركز النور التعليمي', nameEn: 'Al Nour Center', logoUrl: null, brand: null, status: 'active' },
  version: 'offline-spike',
  access: 'full',
};

export const FAKE_USER: SessionUser = {
  id: 7,
  name: 'موظف الاستقبال',
  login: 'reception',
  kind: 'tenant',
  isOwner: false,
  roles: [],
  perms: ['payment:collect', 'attendance:mark', 'cash:shift', 'student:read'],
  teacherId: null,
  avatar: null,
  settings: { lang: 'ar', numerals: 'latn', theme: 'light', density: 'comfortable', pageSize: 25 } as SessionUser['settings'],
};

const STUDENT_ID = 16;
const SESSION_ID = 501;
const STUDENT: PosCandidate = {
  id: STUDENT_ID, code: 'N00016', name: 'رنا أيمن المصري', nameAr: 'رنا أيمن المصري', grade: 'الثالث الثانوي',
  phone: '01000001016', guardianPhone: '01000002016', guardianName: 'أيمن عادل المصري', status: 'active', active: true,
};
const DRAWER = { id: 31, code: '1101', name: { ar: 'خزينة الاستقبال', en: 'Reception drawer' }, busyBy: null, balance: 200 };

const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

@Injectable()
export class FakeLocalApi extends LocalApi {
  private due = 1800;
  private status: AttendanceStatus | null = null;
  private shift: ShiftDto | null = null;
  private lastPayment: { id: number; receiptNo: string; amount: number; method: string; createdAt: string } | null = null;
  private seq = 44;

  override async handle(req: LocalRequest): Promise<LocalResponse> {
    const route = `${req.method} ${req.path}`;
    switch (route) {
      case `GET ${API.pos.lookup}`:
        return this.ok(this.lookup(req.query['q'] ?? ''));
      case `GET ${API.pos.student(STUDENT_ID)}`:
        return this.ok(this.card());
      case `GET ${API.settings.center}`:
        return this.ok({ nameAr: FAKE_BOOT.tenant!.nameAr, nameEn: FAKE_BOOT.tenant!.nameEn, logoUrl: null, paymentMethods: ['cash'], receiptPaper: '80mm' });
      case `GET ${API.acc.currentShift}`:
        return this.ok(this.currentShift());
      case `POST ${API.acc.openShift}`:
        return this.ok(this.openShift(req.body as ShiftOpenRequest));
      case `POST ${API.billing.collect}`:
        return this.collect(req);
      case `GET ${API.billing.receipt(this.lastPayment?.id ?? -1)}`:
        return this.ok(this.receipt());
      case `POST ${API.attendance.checkIn(SESSION_ID)}`:
        return this.ok(this.checkIn(req.body as CheckInRequest));
    }
    // the spec fails on any console error, so a call the fake does not answer can't pass unseen
    console.error(`offline: no local answer for ${route}`);
    return { status: 501, body: { code: 'offline_unsupported', message: route } };
  }

  private ok(body: unknown): LocalResponse {
    return { status: 200, body };
  }

  private lookup(q: string): PosLookupResponse {
    const hit = q.trim().toUpperCase() === STUDENT.code;
    return { query: q.trim(), matchedBy: hit ? 'code' : null, candidates: hit ? [STUDENT] : [], more: false, card: hit ? this.card() : null };
  }

  private card(): PosStudentCard {
    const today = cairoToday();
    const now = new Date();
    const session: PosSession = {
      sessionId: SESSION_ID, groupId: 11, groupName: 'فيزياء الثالث الثانوي', subject: 'فيزياء', teacher: 'أ. سامي', room: '2', date: today,
      startTime: '10:00', endTime: '12:00', startsAt: now.toISOString(), state: 'scheduled', phase: 'live', lessonNo: 3, member: true, status: this.status,
      checkInAt: this.status ? now.toISOString() : null, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null, coveredBy: null,
    } as PosSession;
    return {
      student: STUDENT,
      today,
      now: now.toISOString(),
      groups: [{ id: 11, name: session.groupName, subject: 'فيزياء', teacher: 'أ. سامي', enrollmentState: 'active' }],
      sessions: [session],
      marks: { recitation: { enabled: false, max: 10 }, homework: { enabled: false, max: 10 } },
      lateAfterMin: 15,
      exams: [],
      money: {
        balance: { dueNow: this.due, overdue: this.due, totalOpen: this.due, nextDue: null, credit: 0 },
        installments: this.due > 0
          ? [{ id: 900, kind: 'monthly', seqNo: 1, periodMonth: today.slice(0, 7), dueDate: today, amount: this.due, discountAmount: 0, studentPlanId: 1, groupId: 11, groupName: session.groupName, paidAmount: 0, residual: this.due, payStatus: 'due', state: 'open' }]
          : [],
        lastPayment: this.lastPayment
          ? { ...this.lastPayment, paymentDate: today, state: 'posted' }
          : null,
      },
    } as PosStudentCard;
  }

  private currentShift(): CurrentShift {
    return {
      shift: this.shift,
      cash: this.shift ? { openingFloat: this.shift.openingFloat, receipts: 0, refunds: 0, walkIns: 0, walkInReturns: 0, otherIncome: 0, expenses: 0, cashIn: 0, cashOut: 0, other: 0, expected: this.shift.openingFloat, pendingExpenses: 0, rejectedExpenses: 0 } : null,
      drawers: [DRAWER],
      requireShift: true,
      live: true,
    };
  }

  private openShift(req: ShiftOpenRequest): ShiftDto {
    this.shift = {
      id: 70, shiftNo: 'SH-OFF-1', drawerId: DRAWER.id, drawerName: DRAWER.name.ar, userId: FAKE_USER.id, userName: FAKE_USER.name, state: 'open', openedAt: new Date().toISOString(),
      openingFloat: req.openingFloat, closedAt: null, closedBy: null, counted: null, expected: null, pendingExpenses: null, variance: null, varianceReason: null, handover: null,
    };
    return this.shift;
  }

  private collect(req: LocalRequest): LocalResponse {
    const body = req.body as CollectPaymentRequest;
    if (!req.idempotencyKey) return { status: 400, body: { code: 'idempotency_required' } };
    this.seq += 1;
    this.lastPayment = { id: 8000 + this.seq, receiptNo: `OFF-3-${String(this.seq).padStart(6, '0')}`, amount: body.amount, method: body.method, createdAt: new Date().toISOString() };
    this.due = Math.max(0, this.due - body.amount);
    const res: CollectPaymentResponse = {
      paymentId: this.lastPayment.id, receiptNo: this.lastPayment.receiptNo, allocations: [{ installmentId: 900, amount: body.amount }], unallocated: 0,
      balance: { dueNow: this.due, overdue: this.due, totalOpen: this.due, nextDue: null, credit: 0 },
    };
    return this.ok(res);
  }

  private receipt(): ReceiptData {
    const p = this.lastPayment!;
    return {
      center: { nameAr: FAKE_BOOT.tenant!.nameAr, nameEn: FAKE_BOOT.tenant!.nameEn, logoUrl: null, phone: '0220000000', address: 'القاهرة', receiptFooter: null, receiptPaper: '80mm' },
      payment: { id: p.id, receiptNo: p.receiptNo, paymentDate: cairoToday(), createdAt: p.createdAt, amount: p.amount, method: p.method, reference: null, state: 'posted' },
      student: { id: STUDENT.id, code: STUDENT.code, name: STUDENT.name, phone: STUDENT.phone },
      lines: [{ description: 'مصروفات الشهر', groupName: 'فيزياء الثالث الثانوي', periodMonth: cairoToday().slice(0, 7), amount: p.amount }],
      balanceAfter: { dueNow: this.due, overdue: this.due, totalOpen: this.due, nextDue: null, credit: 0 },
      balanceAt: 'payment',
      publicUrl: 'https://demo.ecms.tadreb.live/r/offline-spike',
      receivedBy: FAKE_USER.name,
    } as ReceiptData;
  }

  private checkIn(req: CheckInRequest): CheckInResponse {
    const previous = this.status;
    this.status = 'present';
    return {
      result: previous === 'present' ? 'already' : 'checked_in', sessionId: SESSION_ID, studentId: req.studentId, status: 'present', previous,
      checkInAt: new Date().toISOString(), guest: false, charged: 0,
      marks: { studentId: req.studentId, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null },
    };
  }
}
