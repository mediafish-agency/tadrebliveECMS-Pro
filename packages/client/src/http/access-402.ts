/**
 * The 402 codes of the API's «اشتراك المركز» gate (SubscriptionAccessGuard; SAAS_ERROR_CODES), with no dependency:
 * the HTTP interceptor (initial bundle) recognises them here and loads SubscriptionAccess (subscription-access.ts, with
 * the notification service) only when one arrives — a center that is never restricted never downloads it.
 */
export const ACCESS_402_CODES = ['subscription_read_only', 'subscription_billing_only'] as const;
export type Access402Code = (typeof ACCESS_402_CODES)[number];

export const isAccess402 = (status: number, code: unknown): code is Access402Code =>
  status === 402 && (ACCESS_402_CODES as readonly unknown[]).includes(code);
