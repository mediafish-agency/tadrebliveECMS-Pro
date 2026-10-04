import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, type AbsenceReminderRow, type DueReminderRow, type DueReminderScope, type LogReminderRequest, type ReminderLogEntry,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';

/** WhatsApp reminders endpoints: absences of a day, money due, the send log and a student's history. */
@Injectable({ providedIn: 'root' })
export class RemindersApi {
  private http = inject(HttpClient);

  absences(date: string): Observable<AbsenceReminderRow[]> {
    return this.http.get<AbsenceReminderRow[]>(API.reminders.absences, { params: { date } });
  }

  dues(scope: DueReminderScope): Observable<DueReminderRow[]> {
    return this.http.get<DueReminderRow[]>(API.reminders.dues, { params: { scope } });
  }

  log(body: LogReminderRequest): Observable<ReminderLogEntry> {
    return this.http.post<ReminderLogEntry>(API.reminders.log, body);
  }

  history(studentId: number, limit = 20): Observable<ReminderLogEntry[]> {
    return this.http.get<ReminderLogEntry[]>(API.reminders.history, { params: { studentId, limit } });
  }
}

/** Mirrors the API rules: `reminder:send`, and money due also needs a money permission and no teacher limit. */
@Injectable({ providedIn: 'root' })
export class ReminderAccess {
  private auth = inject(AuthService);

  canSend(): boolean {
    return this.auth.can('reminder:send');
  }

  canSendDues(): boolean {
    const u = this.auth.user();
    if (!u || !this.canSend()) return false;
    const teacherLimited = !u.isOwner && u.roles.includes('teacher');
    return !teacherLimited && ['payment:read', 'installment:read', 'payment:collect', 'report:finance'].some((p) => this.auth.can(p));
  }
}
