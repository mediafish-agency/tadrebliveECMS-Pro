/**
 * The order page's rules (pure, no Angular; unit-tested in order-actions.spec.ts): which actions a user may take on an
 * order in its status (the API checks the same and answers 403 / 409 otherwise), what a line can still give back, the
 * return dialog's quantities as a request, and the «إبلاغ بجاهزية الطلب» message (formal Arabic: it goes to a guardian).
 */
import {
  canCollectAtPos, canRefund, canReturnBooks, canSellBooks, toLatinDigits,
  type InvOrderDto, type InvOrderLineDto, type PermUser, type ReturnRequest,
} from '@ecms/shared';

export interface OrderActions {
  /** «تسليم»: a ready pre-order; a paid one also needs payment:collect */
  deliver: boolean;
  /** «إلغاء الطلب»: not delivered yet */
  cancel: boolean;
  /** «إرجاع»: delivered lines left; a walk-in's cash back also needs payment:refund */
  return: boolean;
  /** «إبلاغ بجاهزية الطلب»: a ready student's order (the page still needs a guardian's or the student's number) */
  notify: boolean;
  /** «إعادة الطباعة»: the receipt or the slip of a delivered order */
  reprint: boolean;
}

/** What is left to return on a line. */
export const returnable = (l: Pick<InvOrderLineDto, 'qty' | 'returnedQty'>): number => Math.max(0, l.qty - l.returnedQty);

export function orderActions(o: InvOrderDto, u: PermUser | null | undefined): OrderActions {
  const sell = canSellBooks(u);
  const delivered = o.status === 'delivered';
  return {
    deliver: o.status === 'ready' && sell && !!o.student && (o.total <= 0 || canCollectAtPos(u)),
    cancel: (o.status === 'awaiting_stock' || o.status === 'ready') && sell,
    return: delivered && canReturnBooks(u) && o.lines.some((l) => returnable(l) > 0) && (!!o.student || canRefund(u)),
    notify: o.status === 'ready' && !!o.student && sell,
    reprint: delivered || o.status === 'returned',
  };
}

/** The return dialog's typed quantities (by line id) as the request's lines; null when one is invalid or none is set. */
export function returnRequestLines(lines: readonly InvOrderLineDto[], draft: Readonly<Record<number, string>>): ReturnRequest['lines'] | null {
  const out: ReturnRequest['lines'] = [];
  for (const l of lines) {
    const raw = toLatinDigits((draft[l.id] ?? '').trim());
    if (!raw || raw === '0') continue;
    if (!/^\d{1,4}$/.test(raw)) return null;
    const qty = Number(raw);
    if (qty > returnable(l)) return null;
    out.push({ lineId: l.id, qty });
  }
  return out.length ? out : null;
}

/** The money a walk-in gets back for these quantities (paid lines at their price). */
export function returnAmount(lines: readonly InvOrderLineDto[], req: ReturnRequest['lines']): number {
  const byId = new Map(lines.map((l) => [l.id, l]));
  return Math.round(req.reduce((s, r) => {
    const l = byId.get(r.lineId);
    return s + (l && !l.free ? r.qty * l.unitPrice : 0);
  }, 0) * 100) / 100;
}

/** «إبلاغ بجاهزية الطلب»: the WhatsApp text to the guardian (formal Arabic, Egyptian MSA). */
export function readyMessage(o: Pick<InvOrderDto, 'orderNo' | 'student'>, centerName: string): string {
  const student = o.student?.name ?? '';
  const center = centerName.trim();
  return `السلام عليكم، نحيطكم علمًا بأن طلب الكتب رقم ${o.orderNo} للطالب ${student} جاهز للاستلام${center ? ` من ${center}` : ' من المركز'}.`;
}
