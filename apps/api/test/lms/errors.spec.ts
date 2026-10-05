/**
 * lms-errors.ts: every documented message of the addon (models/developer_api_spec.py ERRORS, docs/API.md «Error codes»)
 * classifies to its key and code; undocumented answers fall back on the code.
 */
import { describe, expect, it } from 'vitest';
import { classify, conflictOf, LMS_MESSAGE_TABLE, lmsErrorCodeOf, type LmsErrorKey, type LmsOutcomeKind } from '../../src/modules/lms/lms-errors.js';

/** [code, message, key, kind] — copied from the addon's error catalogue. */
const DOCUMENTED: [number, string, LmsErrorKey, LmsOutcomeKind][] = [
  [401, 'Missing API credentials.', 'missing_credentials', 'auth'],
  [401, 'Invalid API credentials.', 'invalid_credentials', 'auth'],
  [403, 'This developer account is suspended.', 'account_suspended', 'forbidden'],
  [403, 'Production access is not enabled for this account.', 'production_disabled', 'forbidden'],
  [403, 'Subscription creation is not enabled for this account.', 'subscriptions_disabled', 'forbidden'],
  [400, 'Invalid call name.', 'invalid_call_name', 'bad_request'],
  [400, "Invalid environment. Use 'test' or 'production'.", 'invalid_environment', 'bad_request'],
  [400, 'data must be an object.', 'invalid_data', 'bad_request'],
  [404, 'Unknown call name.', 'unknown_call_name', 'bad_request'],
  [400, 'Invalid request.', 'invalid_request', 'bad_request'],
  [400, 'instance_id is required and must be an integer.', 'invalid_instance_id', 'bad_request'],
  [404, 'Instance not found for this account.', 'instance_not_found', 'invalid_target'],
  [400, 'identifier is required and must be a phone number or an email.', 'invalid_identifier', 'bad_request'],
  [400, 'limit must be an integer.', 'invalid_limit_type', 'bad_request'],
  [400, 'limit must be between 1 and 200.', 'invalid_limit_range', 'bad_request'],
  [400, 'offset must be an integer.', 'invalid_offset_type', 'bad_request'],
  [400, 'offset must be a positive integer or zero.', 'invalid_offset_range', 'bad_request'],
  [400, 'idempotency_key is required and must be a string of 1 to 128 characters.', 'missing_idempotency_key', 'bad_request'],
  [409, 'This idempotency_key was already used with different parameters.', 'idempotency_key_conflict', 'key_conflict'],
  [409, 'An identical request is still being processed. Please retry in a few seconds.', 'request_in_progress', 'in_progress'],
  [400, 'account_number is required and must be a string.', 'invalid_account_number', 'bad_request'],
  [404, 'No student account matches this account number.', 'student_not_found', 'no_account'],
  [409, 'More than one account matches this account number. Contact support.', 'ambiguous_account', 'ambiguous'],
  [400, 'course_id is required and must be an integer.', 'invalid_course_id', 'bad_request'],
  [404, 'Course not found for this instance.', 'course_not_found', 'invalid_target'],
  [400, 'This course is not available for subscription through the integration.', 'course_not_supported', 'invalid_target'],
  [400, 'group_id must be an integer.', 'invalid_group_id', 'bad_request'],
  [400, 'group_id is required for this course.', 'group_required', 'invalid_target'],
  [404, 'Group not found for this course.', 'group_not_found', 'invalid_target'],
  [409, 'This student already has an active subscription for this course that overlaps the requested period.', 'already_subscribed', 'conflict'],
  [502, 'The enrollment could not be completed. Please retry or contact support.', 'enrollment_failed', 'retry'],
  [400, 'subscription_id is required and must be an integer.', 'invalid_subscription_id', 'bad_request'],
  [404, 'Subscription not found for this account.', 'subscription_not_found', 'not_found'],
  [409, 'This subscription has already been billed and can no longer be removed.', 'subscription_already_billed', 'billed'],
  [409, 'This subscription can no longer be removed. Removal is only possible within 7 days of its creation.', 'removal_window_expired', 'window_expired'],
  [409, 'This subscription is already suspended.', 'already_suspended', 'already_suspended'],
  [409, 'This subscription is not suspended.', 'not_suspended', 'not_suspended'],
  [502, 'The subscription could not be updated. Please retry or contact support.', 'platform_update_failed', 'retry'],
  [500, 'Internal server error.', 'internal_error', 'retry'],
];

describe('LMS error classifier', () => {
  it.each(DOCUMENTED)('%i %s', (code, message, key, kind) => {
    expect(classify({ code, status: 'error', message, data: {} })).toEqual({ kind, key, code, message });
  });

  it('the table holds exactly the documented messages', () => {
    expect(Object.keys(LMS_MESSAGE_TABLE).sort()).toEqual(DOCUMENTED.map((d) => d[1]).sort());
    for (const [code, message] of DOCUMENTED) expect(LMS_MESSAGE_TABLE[message]!.code).toBe(code);
  });

  it('success, whitespace, a machine error key, and undocumented answers', () => {
    expect(classify({ code: 200, status: 'success', data: {} }).kind).toBe('ok');
    expect(classify({ code: 404, status: 'error', message: '  Course not found\nfor this instance. ' }).key).toBe('course_not_found');
    expect(classify({ code: 409, status: 'error', message: 'Reworded', error: 'removal_window_expired' }).kind).toBe('window_expired');
    expect(classify({ code: 409, status: 'error', message: 'Something new.', data: { conflict: { subscription_id: 5 } } }).kind).toBe('conflict');
    expect(classify({ code: 409, status: 'error', message: 'Something new.' }).kind).toBe('retry');
    expect(classify({ code: 401, status: 'error', message: 'Nope.' }).kind).toBe('auth');
    expect(classify({ code: 403, status: 'error', message: 'Nope.' }).kind).toBe('forbidden');
    expect(classify({ code: 502, status: 'error', message: 'Gateway.' }).kind).toBe('retry');
    expect(classify({ code: 418, status: 'error', message: 'Teapot.' }).kind).toBe('unknown');
  });

  it('reads data.conflict', () => {
    expect(conflictOf({ conflict: { subscription_id: 8001, course_id: 9001, group_id: 9501, start_date: '2026-02-01', end_date: '2026-06-30T00:00:00Z', suspended: true } }))
      .toEqual({ subscriptionId: 8001, courseId: 9001, groupId: 9501, startDate: '2026-02-01', endDate: '2026-06-30', suspended: true });
    expect(conflictOf({ conflict: { subscription_id: null, course_id: 9003, group_id: 9503, suspended: false } })?.subscriptionId).toBeNull();
    expect(conflictOf({})).toBeNull();
  });

  it('maps outcomes to our error codes', () => {
    expect(lmsErrorCodeOf({ kind: 'auth', key: 'invalid_credentials' })).toBe('lms_auth_failed');
    expect(lmsErrorCodeOf({ kind: 'forbidden', key: 'production_disabled' })).toBe('lms_forbidden');
    expect(lmsErrorCodeOf({ kind: 'invalid_target', key: 'instance_not_found' })).toBe('lms_instance_not_found');
    expect(lmsErrorCodeOf({ kind: 'invalid_target', key: 'group_required' })).toBe('lms_group_required');
    expect(lmsErrorCodeOf({ kind: 'invalid_target', key: 'course_not_supported' })).toBe('lms_invalid_course');
    expect(lmsErrorCodeOf({ kind: 'retry', key: 'internal_error' })).toBe('lms_unreachable');
  });
});
