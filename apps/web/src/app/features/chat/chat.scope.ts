import { provideTranslocoScope } from '@jsverse/transloco';
import { CHAT_TID } from '@ecms/shared';

/** OWNER: W2 (Phase 5). The `chat` i18n scope (public/i18n/chat/{ar,en}.json; keys `chat.*`): every inbox screen and dialog. */
export const CHAT_SCOPE = provideTranslocoScope('chat');

/** The inbox's own test ids besides the shared CHAT_TID (dialogs and controls CHAT_TID does not name). */
export const CHAT_TID_W2 = {
  info: 'chat-info', context: 'chat-context', ctxClose: 'chat-context-close', older: 'chat-older', pill: 'chat-new-pill', toBottom: 'chat-to-bottom',
  text: 'chat-text', file: 'chat-file', fileChip: 'chat-file-chip', removeFile: 'chat-remove-file', composeError: 'chat-compose-error',
  readOnly: 'chat-read-only', paused: 'chat-paused', resend: (key: string | number) => `chat-resend-${key}`, tick: (id: number) => `chat-tick-${id}`,
  templateSend: 'chat-template-send', templateStudent: (id: number) => `chat-template-student-${id}`, startSearch: 'chat-start-search',
  startStudent: (id: number) => `chat-start-student-${id}`, startSend: 'chat-start-send', assignee: (id: number | 'none') => `chat-assignee-${id}`,
  more: 'chat-more', empty: CHAT_TID.empty, pick: CHAT_TID.pick, image: (id: number) => `chat-image-${id}`, download: (id: number) => `chat-download-${id}`,
  lightbox: 'chat-lightbox', retryList: 'chat-retry-list', reply: (id: number) => `chat-reply-${id}`, cancelReply: 'chat-cancel-reply',
} as const;
