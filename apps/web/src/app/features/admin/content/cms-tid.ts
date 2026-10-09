/**
 * Test ids of the content screens that `TID.cms` (@ecms/shared testids.ts, read-only for W2) does not have yet. Same
 * `cms-` prefix; proposed for TID.cms in the W2 report so e2e (Q1) can import them from @ecms/shared.
 */
export const CMS_TID = {
  nav: (key: string) => `cms-nav-${key}`,
  newPost: 'cms-new-post',
  postRow: (id: number) => `cms-post-${id}`,
  newRedirect: 'cms-new-redirect',
  globalSave: 'cms-global-save',
  globalPublish: 'cms-global-publish',
  secret: (key: string) => `cms-secret-${key}`,
  analyticsSave: 'cms-analytics-save',
  createSystemPage: (kind: string) => `cms-create-${kind}`,
} as const;
