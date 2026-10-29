/**
 * What «إلغاء المستند» says will happen (the void dialog's body): a pending expense's advance, a vendor bill's payments
 * going back, a vendor payment's money going back — to «جاري المالك» (3102) when the owner paid it himself, never «the
 * treasury» then (review fix 8) — or a cash document's reversal. Keys of the `accounting` scope.
 */
export interface VoidTextData {
  kind: 'expense' | 'income' | 'transfer' | 'vendor-bill' | 'vendor-payment';
  /** a pending expense */
  pending: boolean;
  /** a vendor payment made from «جاري المالك» */
  ownerSide?: boolean;
}

export function voidBodyKey(d: VoidTextData): string {
  if (d.pending) return 'accounting.doc.voidPendingBody';
  if (d.kind === 'vendor-bill') return 'accounting.vendorDoc.voidBillBody';
  if (d.kind === 'vendor-payment') return d.ownerSide ? 'accounting.vendorDoc.voidPaymentOwnerBody' : 'accounting.vendorDoc.voidPaymentBody';
  return 'accounting.doc.voidBody';
}
