import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, CREATED_AT, opt } from './common.js';
import { PAYMENT_METHODS } from './billing.js';

/**
 * «الكتب والمذكرات» (inventory.ts, docs/INVENTORY.md): the generic engine's lists and forms of the inventory. Items and
 * suppliers are edited through the engine (the item hooks check the barcode, turn an ISBN-10 into its ISBN-13 and give
 * an internal EAN-13 to an item without one); everything that moves stock or money is a custom endpoint
 * (API.inventory.*), so those models are read-only here. Never for a teacher-limited user (the money models answer 403;
 * the custom endpoints check canSellBooks / canManageStock).
 */

export const INV_ITEM_KIND_OPTIONS = [
  opt('book', 'كتاب', 'Book', undefined, ['كتب', 'book']),
  opt('handout', 'مذكرة', 'Handout', undefined, ['مذكرات', 'ملزمة', 'ملازم', 'handout']),
  opt('other', 'أخرى', 'Other'),
];

export const INV_BARCODE_TYPE_OPTIONS = [
  opt('isbn', 'ISBN', 'ISBN'),
  opt('ean13', 'EAN-13', 'EAN-13'),
  opt('ean8', 'EAN-8', 'EAN-8'),
  opt('internal', 'رمز شريطي داخلي', 'Internal'),
  opt('other', 'كود آخر', 'Other code'),
];

export const INV_MOVE_KIND_OPTIONS = [
  opt('receive', 'استلام', 'Received'),
  opt('sale', 'بيع', 'Sale'),
  opt('handover', 'تسليم مجاني', 'Free hand-over'),
  opt('ship', 'شحن', 'Shipped'),
  opt('return', 'مرتجع', 'Return'),
  opt('ship_return', 'مرتجع شحن', 'Shipping return'),
  opt('adjust', 'تسوية', 'Adjustment'),
  opt('count', 'جرد', 'Stock count'),
  opt('write_off', 'إعدام تالف', 'Write-off'),
];

export const INV_ORDER_STATUS_OPTIONS = [
  opt('awaiting_stock', 'في انتظار البضاعة', 'Awaiting stock', 'warn'),
  opt('ready', 'جاهز للاستلام', 'Ready for pickup', 'info'),
  opt('delivered', 'تم التسليم', 'Delivered', 'ok'),
  // phase 2 (shipping) adds 'shipping' «قيد الشحن» and 'return_pending' «في انتظار المرتجع»: the DB CHECK already allows
  // them, but no phase-1 order can reach them, so the screens don't offer them yet
  opt('returned', 'مرتجع', 'Returned', 'muted'),
  opt('cancelled', 'ملغى', 'Cancelled', 'muted'),
];

export const INV_CHANNEL_OPTIONS = [opt('pickup', 'استلام من المركز', 'Pickup'), opt('shipping', 'شحن', 'Shipping')];
export const INV_PAY_MODE_OPTIONS = [
  opt('prepaid', 'مدفوع في المركز', 'Paid at the center'),
  opt('cod', 'الدفع عند الاستلام', 'Cash on delivery'),
  opt('free', 'مجاني', 'Free'),
];

const CODE_FIELD = { type: 'char', label: { ar: 'الكود', en: 'Code' }, readonly: true, search: true, sort: true, list: true, imp: true, exp: true } as const;

/**
 * «الأصناف»: a book, a handout or anything else the center sells or hands out. The barcode is the publisher's ISBN / EAN
 * (checked: a wrong check digit is refused, an ISBN-10 becomes its ISBN-13) or, left empty, an internal EAN-13 (`29…`).
 * `freeForEnrolled`: one free copy per student actively enrolled in a group matching ALL of its links (group, subject,
 * grade, teacher; at least one). Importable by barcode or code (an ISBN list from a publisher). The stock figures are
 * computed (inv_stock, the default location).
 */
export const invItemModel: ModelDef = {
  name: 'inv-item', table: 'invItems', scope: 'tenant', icon: 'book-marked',
  label: { one: { ar: 'صنف', en: 'Item' }, many: { ar: 'الأصناف', en: 'Items' } },
  rec: 'nameAr', order: 'nameAr asc', archivable: true, searchText: true, importable: true, exportable: true,
  upsertKeys: [['barcode'], ['code']],
  fields: {
    code: CODE_FIELD,
    nameAr: { type: 'char', label: { ar: 'اسم الصنف', en: 'Name (AR)' }, required: true, maxLen: 200, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['الصنف', 'الاسم', 'اسم الكتاب', 'الكتاب'] },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, maxLen: 200, search: true, list: 'optional', imp: true, exp: true, aliases: ['الاسم بالإنجليزي'] },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: INV_ITEM_KIND_OPTIONS, required: true, default: 'book', filter: true, groupBy: true, list: true, imp: true, exp: true },
    barcode: {
      type: 'char', label: { ar: 'الرمز الشريطي', en: 'Barcode' }, maxLen: 40, search: true, sort: true, list: true, imp: true, exp: true,
      // import headers as centers write them (the colloquial «باركود» included: an alias is matched, never shown)
      aliases: ['ISBN', 'isbn', 'ردمك', 'رقم الكتاب الدولي', 'باركود', 'الباركود'],
    },
    barcodeType: { type: 'selection', label: { ar: 'نوع الرمز الشريطي', en: 'Barcode type' }, options: INV_BARCODE_TYPE_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    price: { type: 'money', label: { ar: 'السعر', en: 'Price' }, required: true, min: 0, max: 100_000, default: 0, sort: true, list: true, imp: true, exp: true, aliases: ['سعر البيع', 'الثمن'] },
    freeForEnrolled: {
      type: 'bool', label: { ar: 'نسخة مجانية للمشتركين', en: 'Free copy for enrolled students' }, default: false, filter: true, groupBy: true, list: true, imp: true, exp: true,
      aliases: ['مجاني', 'مجانا'],
    },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true },
    subjectId: { type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, relation: { model: 'subject', display: 'nameAr', importKeys: ['code', 'nameAr', 'nameEn'] }, filter: true, groupBy: true, list: true, imp: true, exp: true },
    gradeId: { type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, relation: { model: 'grade', display: 'nameAr', importKeys: ['nameAr', 'shortAr', 'nameEn'] }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, relation: { model: 'teacher', display: 'nameAr', importKeys: ['code', 'nameAr', 'phone'] }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true },
    reorderLevel: { type: 'int', label: { ar: 'حد إعادة الطلب', en: 'Reorder level' }, min: 0, max: 100_000, default: 0, list: 'optional', imp: true, exp: true },
    allowNegative: { type: 'bool', label: { ar: 'السماح بالبيع بدون رصيد', en: 'Allow selling without stock' }, default: false, filter: true },
    onHand: {
      type: 'int', label: { ar: 'الرصيد', en: 'On hand' }, sql: '(select coalesce(sum(s.on_hand), 0)::int from inv_stock s where s.item_id = t.id)',
      sort: true, filter: true, list: true, exp: true,
    },
    available: {
      type: 'int', label: { ar: 'المتاح', en: 'Available' }, sql: '(select coalesce(sum(s.on_hand - s.reserved), 0)::int from inv_stock s where s.item_id = t.id)',
      sort: true, filter: true, list: 'optional', exp: true,
    },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', maxLen: 500, imp: true, exp: true },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'free', group: 'free', label: { ar: 'مجاني للمشتركين', en: 'Free for enrolled' }, domain: ['freeForEnrolled', '=', true] },
    { key: 'paid', group: 'free', label: { ar: 'بسعر', en: 'Paid' }, domain: ['freeForEnrolled', '=', false] },
    { key: 'out', group: 'stock', label: { ar: 'نفد من المخزن', en: 'Out of stock' }, domain: ['available', '<=', 0] },
    { key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] },
  ],
  form: [
    { label: { ar: 'بيانات الصنف', en: 'Item' }, fields: ['nameAr', 'nameEn', 'kind', 'barcode', 'barcodeType', 'code', 'price'] },
    { label: { ar: 'الارتباط والنسخة المجانية', en: 'Links and the free copy' }, fields: ['freeForEnrolled', 'groupId', 'subjectId', 'gradeId', 'teacherId'] },
    { label: { ar: 'المخزون', en: 'Stock' }, fields: ['onHand', 'reorderLevel', 'allowNegative', 'notes'] },
  ],
};

/** «الموردون»: who the center buys from (optional on a goods receipt). */
export const invSupplierModel: ModelDef = {
  name: 'inv-supplier', table: 'invSuppliers', scope: 'tenant', icon: 'truck',
  label: { one: { ar: 'مورد', en: 'Vendor' }, many: { ar: 'الموردون', en: 'Vendors' } },
  rec: 'name', order: 'name asc', archivable: true, importable: true, exportable: true,
  upsertKeys: [['name']],
  fields: {
    name: { type: 'char', label: { ar: 'اسم المورد', en: 'Name' }, required: true, maxLen: 200, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['المورد', 'الاسم'] },
    contactName: { type: 'char', label: { ar: 'اسم المسؤول', en: 'Contact person' }, maxLen: 120, search: true, list: 'optional', imp: true, exp: true },
    phone: { type: 'phone', label: { ar: 'رقم الهاتف', en: 'Phone' }, validator: 'egPhone', search: true, list: true, imp: true, exp: true, aliases: ['الموبايل', 'المحمول', 'التليفون'] },
    // ACC-2: a general vendor (not only books): its tax number, and what the center owes it (2101; report:finance only)
    taxId: { type: 'char', label: { ar: 'رقم التسجيل الضريبي', en: 'Tax ID' }, maxLen: 40, search: true, list: 'optional', imp: true, exp: true, aliases: ['الرقم الضريبي'] },
    balance: {
      type: 'money', label: { ar: 'الرصيد المستحق له', en: 'Balance owed' }, readonly: true, agg: 'sum', list: 'optional', exp: true, finance: true,
      sql: "(select coalesce(sum(l.credit - l.debit), 0) from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = t.id)",
    },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', maxLen: 500, imp: true, exp: true },
    active: ACTIVE_FIELD,
  },
  filters: [{ key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] }],
};

/** «حركة المخزون»: every stock move (append-only; on hand = Σ moves). Written only by API.inventory. No cost column here. */
export const invMoveModel: ModelDef = {
  name: 'inv-move', table: 'invMoves', scope: 'tenant', icon: 'arrow-left-right',
  label: { one: { ar: 'حركة مخزون', en: 'Stock move' }, many: { ar: 'حركة المخزون', en: 'Stock moves' } },
  rec: 'id', order: 'createdAt desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    createdAt: { type: 'datetime', label: { ar: 'الوقت', en: 'Time' }, readonly: true, sort: true, filter: true, groupBy: ['day', 'month'], list: true, exp: true },
    itemId: { type: 'many2one', label: { ar: 'الصنف', en: 'Item' }, readonly: true, relation: { model: 'inv-item', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'نوع الحركة', en: 'Kind' }, options: INV_MOVE_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    qty: { type: 'int', label: { ar: 'الكمية', en: 'Quantity' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    orderId: { type: 'many2one', label: { ar: 'الطلب', en: 'Order' }, readonly: true, relation: { model: 'inv-order', display: 'orderNo', importKeys: [] }, filter: true, list: true, exp: true },
    receiptId: { type: 'many2one', label: { ar: 'إذن الاستلام', en: 'Goods receipt' }, readonly: true, relation: { model: 'inv-receipt', display: 'receiptNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    countId: { type: 'many2one', label: { ar: 'الجرد', en: 'Stock count' }, readonly: true, relation: { model: 'inv-count', display: 'id', importKeys: [] }, filter: true, list: 'optional', exp: true },
    note: { type: 'char', label: { ar: 'ملاحظة', en: 'Note' }, readonly: true, search: true, list: 'optional', exp: true },
    createdBy: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['createdAt', 'range', 'today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['createdAt', 'range', 'this_month'] },
    { key: 'in', group: 'dir', label: { ar: 'وارد', en: 'In' }, domain: ['qty', '>', 0] },
    { key: 'out', group: 'dir', label: { ar: 'صادر', en: 'Out' }, domain: ['qty', '<', 0] },
  ],
};

/** «النسخ المجانية المسلّمة»: one given copy per (item, student); a return voids it. Written only by API.inventory. */
export const invFreeGrantModel: ModelDef = {
  name: 'inv-free-grant', table: 'invFreeGrants', scope: 'tenant', icon: 'gift',
  label: { one: { ar: 'نسخة مجانية', en: 'Free copy' }, many: { ar: 'النسخ المجانية', en: 'Free copies' } },
  rec: 'id', order: 'givenAt desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    givenAt: { type: 'datetime', label: { ar: 'تاريخ التسليم', en: 'Given on' }, readonly: true, sort: true, filter: true, groupBy: ['day', 'month'], list: true, exp: true },
    itemId: { type: 'many2one', label: { ar: 'الصنف', en: 'Item' }, readonly: true, relation: { model: 'inv-item', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, search: true, list: true, exp: true },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, readonly: true, relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    orderId: { type: 'many2one', label: { ar: 'الطلب', en: 'Order' }, readonly: true, relation: { model: 'inv-order', display: 'orderNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, filter: true, groupBy: true, list: true, exp: true,
      options: [opt('given', 'مسلّمة', 'Given', 'ok'), opt('void', 'ملغاة', 'Void', 'muted')],
    },
    givenBy: { type: 'many2one', label: { ar: 'سلّمها', en: 'Given by' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
  },
  filters: [{ key: 'given', group: 'state', label: { ar: 'مسلّمة', en: 'Given' }, domain: ['state', '=', 'given'] }],
  defaultFilters: ['given'],
};

/** «أذون الاستلام»: goods received (GR-YYYY-NNNNNN), created by «استلام بضاعة»; the lines are its `receive` moves. */
export const invReceiptModel: ModelDef = {
  name: 'inv-receipt', table: 'invReceipts', scope: 'tenant', icon: 'package-plus',
  label: { one: { ar: 'إذن استلام', en: 'Goods receipt' }, many: { ar: 'أذون الاستلام', en: 'Goods receipts' } },
  rec: 'receiptNo', order: 'receiptDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    receiptNo: { type: 'char', label: { ar: 'رقم الإذن', en: 'Receipt #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    receiptDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    supplierId: { type: 'many2one', label: { ar: 'المورد', en: 'Supplier' }, readonly: true, relation: { model: 'inv-supplier', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    reference: { type: 'char', label: { ar: 'رقم فاتورة المورد', en: 'Supplier invoice #' }, readonly: true, search: true, list: 'optional', exp: true },
    totalQty: { type: 'int', label: { ar: 'عدد النسخ', en: 'Copies' }, readonly: true, agg: 'sum', list: true, exp: true },
    // what the center paid: report:finance only (FieldDef.finance)
    totalCost: { type: 'money', label: { ar: 'إجمالي التكلفة', en: 'Total cost' }, readonly: true, agg: 'sum', list: 'optional', exp: true, finance: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, exp: true },
    createdBy: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, list: 'optional', exp: true },
    createdAt: CREATED_AT,
  },
};

/** «الجرد»: a stock count (opened with the expected quantities, counted, then posted as `count` moves). */
export const invCountModel: ModelDef = {
  name: 'inv-count', table: 'invCounts', scope: 'tenant', icon: 'clipboard-list',
  label: { one: { ar: 'جرد', en: 'Stock count' }, many: { ar: 'الجرد', en: 'Stock counts' } },
  rec: 'id', order: 'createdAt desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    createdAt: { type: 'datetime', label: { ar: 'تاريخ الفتح', en: 'Opened on' }, readonly: true, sort: true, filter: true, groupBy: ['month'], list: true, exp: true },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, filter: true, groupBy: true, list: true, exp: true,
      options: [opt('draft', 'مفتوح', 'Open', 'warn'), opt('posted', 'مُرحّل', 'Posted', 'ok'), opt('cancelled', 'ملغى', 'Cancelled', 'muted')],
    },
    note: { type: 'char', label: { ar: 'ملاحظة', en: 'Note' }, readonly: true, search: true, list: true, exp: true },
    linesCount: { type: 'int', label: { ar: 'عدد الأصناف', en: 'Items' }, sql: '(select count(*)::int from inv_count_lines l where l.count_id = t.id)', list: true },
    postedAt: { type: 'datetime', label: { ar: 'تاريخ الترحيل', en: 'Posted on' }, readonly: true, sort: true, list: true, exp: true },
    createdBy: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, list: 'optional', exp: true },
  },
};

/**
 * «الطلبات»: one sale / hand-over at the reception, a pre-order or a walk-in sale (BO-YYYY-NNNNNN). Money: the student's
 * receipt pays its charges; never for a teacher-limited user. The order page is a custom form (features/views.ts).
 */
export const invOrderModel: ModelDef = {
  name: 'inv-order', money: true, table: 'invOrders', scope: 'tenant', icon: 'shopping-bag',
  label: { one: { ar: 'طلب كتب', en: 'Book order' }, many: { ar: 'طلبات الكتب', en: 'Book orders' } },
  rec: 'orderNo', order: 'createdAt desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    orderNo: { type: 'char', label: { ar: 'رقم الطلب', en: 'Order #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    createdAt: { type: 'datetime', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, sort: true, filter: true, groupBy: ['day', 'week', 'month'], list: true, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    walkInName: { type: 'char', label: { ar: 'المشتري (بيع سريع)', en: 'Walk-in buyer' }, readonly: true, search: true, list: 'optional', exp: true },
    walkIn: { type: 'bool', label: { ar: 'بيع سريع', en: 'Walk-in sale' }, sql: '(t.student_id is null)', filter: true, groupBy: true, list: 'optional', exp: true },
    status: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: INV_ORDER_STATUS_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    channel: { type: 'selection', label: { ar: 'طريقة الاستلام', en: 'Channel' }, options: INV_CHANNEL_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    payMode: { type: 'selection', label: { ar: 'الدفع', en: 'Payment' }, options: INV_PAY_MODE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    total: { type: 'money', label: { ar: 'الإجمالي', en: 'Total' }, readonly: true, sort: true, agg: 'sum', list: true, exp: true },
    paymentId: { type: 'many2one', label: { ar: 'الإيصال', en: 'Receipt' }, readonly: true, relation: { model: 'payment', display: 'receiptNo', importKeys: [] }, list: 'optional', exp: true },
    method: {
      type: 'selection', label: { ar: 'طريقة الدفع', en: 'Method' }, options: PAYMENT_METHODS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true,
      sql: "coalesce((select p.method from payments p where p.id = t.payment_id), (select c.method from inv_cash_sales c where c.order_id = t.id and c.kind = 'sale' limit 1))",
    },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, exp: true },
    createdBy: { type: 'many2one', label: { ar: 'بواسطة', en: 'By' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['createdAt', 'range', 'today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['createdAt', 'range', 'this_month'] },
    { key: 'open', group: 'status', label: { ar: 'طلبات مفتوحة', en: 'Open pre-orders' }, domain: ['status', 'in', ['awaiting_stock', 'ready']] },
    { key: 'ready', group: 'status', label: { ar: 'جاهز للاستلام', en: 'Ready for pickup' }, domain: ['status', '=', 'ready'] },
    { key: 'walk_in', group: 'buyer', label: { ar: 'بيع سريع', en: 'Walk-in sales' }, domain: ['walkIn', '=', true] },
  ],
};

/** One line of an order (embedded in the order page; read-only). */
export const invOrderLineModel: ModelDef = {
  name: 'inv-order-line', money: true, table: 'invOrderLines', scope: 'tenant', icon: 'list',
  label: { one: { ar: 'سطر طلب', en: 'Order line' }, many: { ar: 'أسطر الطلبات', en: 'Order lines' } },
  rec: 'id', order: 'id asc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    orderId: { type: 'many2one', label: { ar: 'الطلب', en: 'Order' }, readonly: true, relation: { model: 'inv-order', display: 'orderNo', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    itemId: { type: 'many2one', label: { ar: 'الصنف', en: 'Item' }, readonly: true, relation: { model: 'inv-item', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    qty: { type: 'int', label: { ar: 'الكمية', en: 'Quantity' }, readonly: true, agg: 'sum', list: true, exp: true },
    unitPrice: { type: 'money', label: { ar: 'سعر الوحدة', en: 'Unit price' }, readonly: true, list: true, exp: true },
    free: { type: 'bool', label: { ar: 'مجاني', en: 'Free' }, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    returnedQty: { type: 'int', label: { ar: 'المرتجع', en: 'Returned' }, readonly: true, agg: 'sum', list: true, exp: true },
  },
};
