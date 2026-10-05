/** API route constants (all under /api; `/internal/*` is never proxied by Caddy). */
export const API = {
  boot: '/api/boot',
  health: '/api/public/health',
  auth: {
    login: '/api/auth/login',
    refresh: '/api/auth/refresh',
    logout: '/api/auth/logout',
    me: '/api/auth/me',
    changePassword: '/api/auth/change-password',
  },
  m: (model: string) => `/api/m/${model}`,
  search: (model: string) => `/api/m/${model}/search`,
  readGroup: (model: string) => `/api/m/${model}/read_group`,
  nameSearch: (model: string) => `/api/m/${model}/name_search`,
  record: (model: string, id: number | string) => `/api/m/${model}/${id}`,
  bulk: (model: string) => `/api/m/${model}/bulk`,
  export: (model: string) => `/api/m/${model}/export`,
  importUpload: (model: string) => `/api/m/${model}/import`,
  importTemplate: (model: string) => `/api/m/${model}/import/template`,
  importSheet: (jobId: string) => `/api/import/${jobId}/sheet`,
  importValidate: (jobId: string) => `/api/import/${jobId}/validate`,
  importCommit: (jobId: string) => `/api/import/${jobId}/commit`,
  importErrors: (jobId: string) => `/api/import/${jobId}/errors.xlsx`,
  settings: { me: '/api/settings/me', center: '/api/settings/center', domains: '/api/settings/domains', verifyDomain: (id: number) => `/api/settings/domains/${id}/verify` },
  users: { password: (id: number) => `/api/users/${id}/password`, roles: (id: number) => `/api/users/${id}/roles` },
  groups: { enroll: (id: number) => `/api/groups/${id}/enroll`, generateSessions: (id: number) => `/api/groups/${id}/sessions/generate` },
  attendance: {
    day: '/api/attendance/day',
    sheet: (sessionId: number) => `/api/sessions/${sessionId}/sheet`,
    save: (sessionId: number) => `/api/sessions/${sessionId}/attendance`,
    /** GET ?studentId=… or ?code=… (GuestCheckResponse) */
    guestCheck: (sessionId: number) => `/api/sessions/${sessionId}/guest-check`,
    /** PATCH { lessonNo, topic } (SessionLessonResponse) */
    lesson: (sessionId: number) => `/api/sessions/${sessionId}/lesson`,
    /** DELETE: take a guest's mark off the sheet (204; 409 member_not_removable for a member) */
    removeGuest: (sessionId: number, studentId: number) => `/api/sessions/${sessionId}/attendance/${studentId}`,
  },
  billing: {
    previewPlan: '/api/plans/preview',
    assignPlan: (studentId: number) => `/api/students/${studentId}/plans`,
    account: (studentId: number) => `/api/students/${studentId}/account`,
    collect: '/api/payments',
    void: (paymentId: number) => `/api/payments/${paymentId}/void`,
    receipt: (paymentId: number) => `/api/payments/${paymentId}/receipt`,
  },
  dashboard: '/api/dashboard',
  /** the current user's notifications (types in notifications.ts) */
  notifications: {
    /** GET ?before=&limit=&unread=1&category= (NotificationPage) */
    list: '/api/notifications',
    /** GET ?after=<id> (NotificationPoll): the fallback while the stream is down */
    poll: '/api/notifications/poll',
    /** POST: mark one read (NotificationReadResponse) */
    read: (id: number) => `/api/notifications/${id}/read`,
    /** POST { category? }: mark all (or one category) read (NotificationReadResponse) */
    readAll: '/api/notifications/read-all',
    /** DELETE: remove it from my list (204) */
    remove: (id: number) => `/api/notifications/${id}`,
    /** GET text/event-stream with `Authorization: Bearer` (NotifStreamEvent); honours Last-Event-ID */
    stream: '/api/notifications/stream',
    /** GET (NavBadges): side-menu counts, permission-scoped */
    badges: '/api/notifications/badges',
  },
  /** GET (AnnouncementRow[]), POST AnnouncementRequest (AnnouncementRow); permission announcement:send */
  announcements: { list: '/api/announcements', create: '/api/announcements' },
  reminders: {
    absences: '/api/reminders/absences',
    dues: '/api/reminders/dues',
    log: '/api/reminders/log',
    history: '/api/reminders/history',
  },
  platform: {
    tenants: '/api/platform/tenants',
    tenantStatus: (id: number) => `/api/platform/tenants/${id}/status`,
    tenantAction: (id: number, action: 'suspend' | 'activate' | 'retry' | 'migrate') => `/api/platform/tenants/${id}/${action}`,
    tenantDomains: (id: number) => `/api/platform/tenants/${id}/domains`,
    verifyDomain: (domainId: number) => `/api/platform/domains/${domainId}/verify`,
    domain: (domainId: number) => `/api/platform/domains/${domainId}`,
  },
} as const;
