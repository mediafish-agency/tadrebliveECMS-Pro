import { describe, expect, it } from 'vitest';
import { auditActionLabel, detailRows } from './audit-details';

describe('audit details as rows', () => {
  it('nested objects flatten to dotted keys; empty values show «—»; lists by index', () => {
    expect(detailRows({ key: 'signup', changes: { mode: ['off', 'assisted'] }, note: null, empty: {} })).toEqual([
      { key: 'key', value: 'signup' }, { key: 'changes.mode.0', value: 'off' }, { key: 'changes.mode.1', value: 'assisted' },
      { key: 'note', value: '—' }, { key: 'empty', value: '{}' },
    ]);
  });

  it('nothing, a scalar, and at most 60 rows', () => {
    expect(detailRows(null)).toEqual([]);
    expect(detailRows('x')).toEqual([{ key: '—', value: 'x' }]);
    expect(detailRows(Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`k${i}`, i])))).toHaveLength(60);
  });
});

describe('auditActionLabel', () => {
  it('names the known actions (the registry\'s labels) and leaves the others to their code', () => {
    expect(auditActionLabel('subscription.extend-trial')).toEqual({ ar: 'تمديد الفترة التجريبية', en: 'Trial extended' });
    expect(auditActionLabel('ops_alert.acked')).toEqual({ ar: 'إغلاق تنبيه', en: 'Alert acknowledged' });
    expect(auditActionLabel('cms.page.create')).toBeNull();
    expect(auditActionLabel(null)).toBeNull();
  });
});
