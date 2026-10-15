import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, CHAT_PATHS,
  type ChatConversationDto, type ChatConversationPage, type ChatFilter, type ChatMessageDto, type ChatMessagesPage, type ChatPatchRequest,
  type ChatSendRequest, type ChatStartRequest, type ChatTemplateOption, type ChatUserRef, type SearchResponse,
} from '@ecms/shared';

/** A student row of «محادثة جديدة»'s search (the engine's student search; the numbers the start may use). */
export interface ChatStudentHit {
  id: number;
  nameAr: string;
  code: string | null;
  guardianPhone: string | null;
  phone: string | null;
  whatsapp: string | null;
}

/**
 * The assignees' list, once the chat API has one (a contract request of W2: `CHAT_PATHS.assignees`, GET → the active
 * chat:reply holders). Until then the picker offers the user himself and the assignees it has seen.
 */
export const CHAT_ASSIGNEES_PATH: string | null = ((CHAT_PATHS as Record<string, unknown>)['assignees'] as string | undefined) ?? null;

/**
 * OWNER: W2 (Phase 5). The typed client of the inbox (CHAT_PATHS, C1's controllers; lazy: CHAT_PATHS stays out of the
 * initial bundle's API object). Reads need chat:read, writes chat:reply (@AllowReadOnly), DELETE whatsapp:manage. Every
 * /api/chat/* answers 404 chat_disabled while the center's inbox is off. Media bytes come as blobs: the Authorization
 * header goes with the request, so no token ever appears in a URL.
 */
@Injectable()
export class ChatApi {
  private http = inject(HttpClient);

  list(q: { filter: ChatFilter; q?: string | null; cursor?: string | null }): Observable<ChatConversationPage> {
    let params = new HttpParams().set('filter', q.filter);
    if (q.q) params = params.set('q', q.q);
    if (q.cursor) params = params.set('cursor', q.cursor);
    return this.http.get<ChatConversationPage>(CHAT_PATHS.conversations, { params });
  }
  conversation(id: number): Observable<ChatConversationDto> {
    return this.http.get<ChatConversationDto>(CHAT_PATHS.conversation(id));
  }
  messages(id: number, before?: number | null): Observable<ChatMessagesPage> {
    const params = before ? new HttpParams().set('before', before) : undefined;
    return this.http.get<ChatMessagesPage>(CHAT_PATHS.messages(id), { params });
  }
  send(id: number, body: ChatSendRequest): Observable<ChatMessageDto> {
    return this.http.post<ChatMessageDto>(CHAT_PATHS.messages(id), body);
  }
  /** multipart `file` (+ `caption`, `clientKey`): ≤ WA_LIMITS.mediaOutMaxBytes, inside the window */
  upload(id: number, file: Blob, filename: string, caption: string | null, clientKey: string): Observable<ChatMessageDto> {
    const form = new FormData();
    form.append('file', file, filename);
    if (caption) form.append('caption', caption);
    form.append('clientKey', clientKey);
    return this.http.post<ChatMessageDto>(CHAT_PATHS.upload(id), form);
  }
  patch(id: number, body: ChatPatchRequest): Observable<ChatConversationDto> {
    return this.http.patch<ChatConversationDto>(CHAT_PATHS.conversation(id), body);
  }
  read(id: number): Observable<ChatConversationDto> {
    return this.http.post<ChatConversationDto>(CHAT_PATHS.read(id), {});
  }
  remove(id: number): Observable<void> {
    return this.http.delete<void>(CHAT_PATHS.conversation(id));
  }
  start(body: ChatStartRequest): Observable<ChatConversationDto> {
    return this.http.post<ChatConversationDto>(CHAT_PATHS.start, body);
  }
  templates(): Observable<ChatTemplateOption[]> {
    return this.http.get<ChatTemplateOption[]>(CHAT_PATHS.templates);
  }
  media(mediaId: number): Observable<Blob> {
    return this.http.get(CHAT_PATHS.mediaFile(mediaId), { responseType: 'blob' });
  }
  /** null while the API has no assignees' list (see CHAT_ASSIGNEES_PATH) */
  assignees(): Observable<ChatUserRef[]> | null {
    return CHAT_ASSIGNEES_PATH ? this.http.get<ChatUserRef[]>(CHAT_ASSIGNEES_PATH) : null;
  }
  /** «محادثة جديدة» for a given student (/chat?student=<id>): the record's name, code and numbers */
  student(id: number): Observable<ChatStudentHit> {
    return this.http.get<ChatStudentHit>(API.record('student', id));
  }
  /** «محادثة جديدة»: students by name / code / number (the engine's search: student:read) */
  students(q: string): Observable<SearchResponse<ChatStudentHit>> {
    return this.http.post<SearchResponse<ChatStudentHit>>(API.search('student'), {
      search: q, limit: 8, fields: ['nameAr', 'code', 'guardianPhone', 'phone', 'whatsapp'],
    });
  }
}
