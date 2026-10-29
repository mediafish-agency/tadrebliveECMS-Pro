import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, type InvOrderDto, type InvOrderLineDto, type PermUser } from '@ecms/shared';
import { orderActions, readyMessage, returnAmount, returnRequestLines, returnable } from './order-actions';

const role = (key: string, extra: string[] = [], roles = [key]): PermUser => ({
  isOwner: key === 'owner', roles, perms: new Set([...SEEDED_ROLES.find((r) => r.key === key)!.permissions, ...extra]),
});

const line = (id: number, qty: number, returnedQty = 0, free = false, unitPrice = 50): InvOrderLineDto =>
  ({ id, itemId: id, name: `صنف ${id}`, barcode: '2900000000018', qty, unitPrice: free ? 0 : unitPrice, free, amount: free ? 0 : qty * unitPrice, returnedQty });

const order = (o: Partial<InvOrderDto> = {}): InvOrderDto => ({
  id: 1, orderNo: 'BO-2026-000007', status: 'ready', channel: 'pickup', payMode: 'prepaid', total: 100, createdAt: '2026-10-27T10:00:00Z',
  lines: [line(1, 2)], student: { id: 9, code: 'ST00009', name: 'يوسف أحمد' }, walkIn: null, paymentId: null, receiptNo: null, paymentState: null,
  cashSales: [], note: null, createdBy: null, readyAt: null, deliveredAt: null, cancelledAt: null, cancelReason: null, returns: [], ...o,
});

describe('the order page\'s actions', () => {
  it('a ready order: deliver (paid needs payment:collect), cancel, notify; never a teacher-limited user', () => {
    expect(orderActions(order(), role('secretary'))).toEqual({ deliver: true, cancel: true, return: false, notify: true, reprint: false });
    // the assistant hands over free copies only
    expect(orderActions(order(), role('assistant')).deliver).toBe(false);
    expect(orderActions(order({ total: 0, payMode: 'free' }), role('assistant')).deliver).toBe(true);
    const teacher = role('teacher', ['book:sell', 'book:return', 'payment:collect']);
    expect(orderActions(order(), teacher)).toEqual({ deliver: false, cancel: false, return: false, notify: false, reprint: false });
  });

  it('a delivered order: return while something is left (a walk-in also needs payment:refund), reprint', () => {
    const delivered = order({ status: 'delivered', lines: [line(1, 2, 1)] });
    expect(orderActions(delivered, role('accountant'))).toMatchObject({ return: true, reprint: true, cancel: false, deliver: false });
    expect(orderActions(order({ status: 'delivered', lines: [line(1, 2, 2)] }), role('accountant')).return).toBe(false);
    const walkIn = order({ status: 'delivered', student: null, walkIn: { name: null, phone: null } });
    expect(orderActions(walkIn, role('accountant')).return).toBe(true);
    expect(orderActions(walkIn, role('admin', [], ['admin'])).return).toBe(true);
    expect(orderActions(walkIn, { isOwner: false, roles: ['x'], perms: new Set(['book:return']) }).return).toBe(false);
    expect(orderActions(order({ status: 'awaiting_stock' }), role('secretary'))).toMatchObject({ cancel: true, deliver: false, notify: false });
  });

  it('the return quantities: up to what is left, Arabic digits, none set = null', () => {
    const lines = [line(1, 3, 1), line(2, 1, 0, true)];
    expect(returnable(lines[0]!)).toBe(2);
    expect(returnRequestLines(lines, { 1: '٢', 2: '1' })).toEqual([{ lineId: 1, qty: 2 }, { lineId: 2, qty: 1 }]);
    expect(returnRequestLines(lines, { 1: '3' })).toBeNull();
    expect(returnRequestLines(lines, { 1: 'x' })).toBeNull();
    expect(returnRequestLines(lines, { 1: '0', 2: '' })).toBeNull();
    expect(returnAmount(lines, [{ lineId: 1, qty: 2 }, { lineId: 2, qty: 1 }])).toBe(100);
  });

  it('the ready message names the order, the student and the center', () => {
    expect(readyMessage(order(), 'مركز النور')).toBe('السلام عليكم، نحيطكم علمًا بأن طلب الكتب رقم BO-2026-000007 للطالب يوسف أحمد جاهز للاستلام من مركز النور.');
    expect(readyMessage(order(), '  ')).toContain('من المركز.');
  });
});
