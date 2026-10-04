import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, canSendDueReminders, canSendReminders,
  type AbsenceReminderRow, type DueReminderRow, type DueReminderScope, type LogReminderRequest, type ReminderLogEntry,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';

/** WhatsApp reminders endpoints: absences of a day, money due and the send log. */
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
}

/** The API's rules (shared with it through @ecms/shared): `reminder:send`; money due also needs a money permission and no teacher limit. */
@Injectable({ providedIn: 'root' })
export class ReminderAccess {
  private auth = inject(AuthService);

  canSend(): boolean {
    return canSendReminders(this.auth.user());
  }

  canSendDues(): boolean {
    return canSendDueReminders(this.auth.user());
  }
}
