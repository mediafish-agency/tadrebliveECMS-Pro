/**
 * «الكتب والمذكرات» (2026-10-29, docs/INVENTORY.md; docs/design/copy/coverage.md row 35): the pictures of
 *   /features/books and /p/books        feat.books.* (desk; the items list and the portal's «كتبي» on phones too)
 *   help 35 books-and-handouts          the items, the barcode, the free copy, the «المخزون» tab and the labels
 *   help 36 books-receiving-and-counts  «استلام بضاعة», the item's stock card, «تسوية», «الجرد», «التقارير»
 *   help 37 books-at-the-reception      the reception screen's «الكتب» tab, the basket, the hand-over slip, «بيع سريع»,
 *                                       a book scanned with no card, «ملخص اليوم»
 *   help 38 books-orders-and-returns    the student page's «الكتب» and «طلب جديد», a ready order, «إرجاع», a returned
 *                                       order, the portal's «كتبي»
 *   og.feat.books, og.help.books, og.landing.books
 * on the seed's books (scripts/showcase/seed.ts, the books step). Nothing here changes the center: every basket, dialog
 * and form is left before its last button (no checkout, no save, no return).
 */
import { API, TID } from '@ecms/shared';
import { A, ALL, DESK, OG_SIZE, OG_VIEW, PHONE, scrollMain, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import type { SeedFacts } from '../lib/world.js';
import { portalGuardianHome, posCard } from './features.js';

const B = (k: ShotKit): NonNullable<SeedFacts['books']> => {
  if (!k.facts.books) throw new Error('no books in seed.json: run the showcase seed with its books step');
  return k.facts.books;
};
const item = (k: ShotKit, key: string): number => B(k).items[key]!;

/** An item's barcode as stored (the hooks' normalized ISBN / EAN or the internal `29…` code). */
async function barcodeOf(k: ShotKit, key: string): Promise<string> {
  const api = await k.owner();
  return String((await api.get<{ barcode: string }>(API.record('inv-item', item(k, key))))['barcode']);
}

/** A scanner: the code typed fast, then Enter, with no text field focused (the reception screen catches it). */
async function scan(k: ShotKit, code: string): Promise<void> {
  await k.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await k.page.keyboard.type(code, { delay: 5 });
  await k.page.keyboard.press('Enter');
  await k.settle();
}

/** The reception screen: the student's card, then the «الكتب» tab. */
async function booksTab(k: ShotKit, studentId = B(k).students.pos): Promise<void> {
  await posCard(k, studentId);
  await k.tid(TID.pos.tab('books')).click();
  await k.tid(TID.pos.books.panel).waitFor();
  await k.tid(TID.pos.books.freeList).waitFor();
  await k.settle();
}

/** The basket of the reception shots: the free revision handout and the physics book (scanned). */
async function basket(k: ShotKit): Promise<void> {
  await booksTab(k);
  await k.tid(TID.pos.books.free(item(k, 'physHandout'))).click();
  await k.tid(TID.pos.books.line(item(k, 'physHandout'), true)).waitFor();
  await scan(k, await barcodeOf(k, 'physBook'));
  await k.tid(TID.pos.books.line(item(k, 'physBook'), false)).waitFor();
  await k.settle();
}

/** «بيع سريع» open with a buyer and two items scanned (the English book's EAN and the workbook's internal code). */
async function quickSale(k: ShotKit): Promise<void> {
  await k.tid(TID.pos.books.quickSale).click();
  await k.tid(TID.pos.books.quickDialog).waitFor();
  await k.tid(TID.pos.books.walkInName).fill(k.t('ولي أمر زائر', 'A visiting parent'));
  await scan(k, await barcodeOf(k, 'engBook'));
  await k.tid(TID.pos.books.line(item(k, 'engBook'), false)).waitFor();
  await scan(k, await barcodeOf(k, 'workbook'));
  await k.tid(TID.pos.books.line(item(k, 'workbook'), false)).waitFor();
  await k.settle();
}

/** «استلام بضاعة» with two lines (a scanned ISBN and a handout found by name), their quantities and costs. */
async function receiveLines(k: ShotKit): Promise<void> {
  const box = k.tid(TID.inv.receiveScan);
  await box.fill(await barcodeOf(k, 'mathBook'));
  await box.press('Enter');
  await k.tid(TID.inv.receiveLine(item(k, 'mathBook'))).waitFor();
  await box.fill(k.t('مذكرة الفيزياء', 'Physics handout'));
  await box.press('Enter');
  await k.tid(TID.inv.receiveResult(item(k, 'phys11Handout'))).click();
  await k.tid(TID.inv.receiveLine(item(k, 'phys11Handout'))).waitFor();
  await k.tid(TID.inv.receiveQty(item(k, 'mathBook'))).fill('20');
  await k.tid(TID.inv.receiveCost(item(k, 'mathBook'))).fill('90');
  await k.tid(TID.inv.receiveQty(item(k, 'phys11Handout'))).fill('25');
  await k.tid(TID.inv.receiveCost(item(k, 'phys11Handout'))).fill('14');
  await k.tid(TID.inv.receiveReference).fill('INV-2026-0433');
  await k.page.keyboard.press('Tab');
  await k.settle();
}

/**
 * The order page's statusbar lists every status of the model, including the two kept for shipping (phase 2: «قيد
 * الشحن», «في انتظار المرتجع»), which no phase-1 order can reach: the pictures leave them out (no shipping is sold yet).
 */
async function noShippingStatuses(k: ShotKit): Promise<void> {
  await k.page.evaluate(() => {
    const hide = new Set(['قيد الشحن', 'في انتظار المرتجع', 'Shipping', 'Return pending']);
    for (const b of document.querySelectorAll<HTMLElement>('ecms-statusbar button')) if (hide.has(b.textContent?.trim() ?? '')) b.style.display = 'none';
  });
}

/** An order page, its phase-2 statuses left out. */
async function orderPage(k: ShotKit): Promise<void> {
  await k.tid(TID.inv.orderStatus).waitFor();
  await k.page.locator('ecms-statusbar button').first().waitFor();
  await noShippingStatuses(k);
  await k.settle();
}

/** The portal's «كتبي» of the view's guardian (the feature shots' family). */
async function portalBooks(k: ShotKit): Promise<void> {
  const id = await portalGuardianHome(k, k.actor('portalFeat'));
  await k.tid(`portal-child-${id}`).click();
  await k.page.waitForURL(/\/portal\/s\//);
  await k.tid(TID.portal.tab('books')).click();
  await k.page.locator('[data-testid^="portal-book-"]').first().waitFor({ timeout: 20_000 });
  await k.settle();
}

const og = (key: string, s: Omit<Shot, 'key' | 'views' | 'viewport'>): Shot => ({ key, views: OG_VIEW, viewport: OG_SIZE, ...s });

const LABEL_ITEMS = ['physBook', 'physHandout', 'mathBook', 'mathHandout', 'engBook', 'workbook'];

export const BOOKS_SHOTS: Shot[] = [
  /* ================= /features/books and /p/books */
  {
    key: 'feat.books.items', role: 'owner', path: A('/m/inv-item'), views: ALL, wait: `${tid(TID.list.table)}, ecms-mobile-cards`,
    alt: { ar: 'قائمة «الأصناف»: الكتب والمذكرات بأنواعها وأسعارها ورموزها الشريطية وأرصدتها', en: 'The Items list: books and handouts with their kind, price, barcode and stock' },
  },
  {
    key: 'feat.books.labels', role: 'owner', path: (k) => `/print/labels?ids=${LABEL_ITEMS.map((x) => item(k, x)).join(',')}&copies=4&layout=a4`, views: DESK,
    wait: tid(TID.inv.labelsPage),
    prepare: async (k) => { await k.tid(TID.inv.label(0)).waitFor(); await k.settle(); },
    alt: { ar: '«طباعة الملصقات»: ورقة A4 من ملصقات الأصناف بأسمائها وأسعارها ورموزها الشريطية', en: 'Print labels: an A4 sheet of item labels with their names, prices and barcodes' },
  },
  {
    key: 'feat.books.receive', role: 'owner', path: A('/books/receive'), views: DESK, wait: tid(TID.inv.receiveScan),
    prepare: receiveLines,
    alt: { ar: '«استلام بضاعة»: صنفان بالكمية وتكلفة الوحدة، ورقم فاتورة المورد', en: 'Receive goods: two items with their quantity and unit cost, and the supplier invoice number' },
  },
  {
    key: 'feat.books.pos', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: basket,
    alt: { ar: 'تبويب «الكتب» في شاشة الاستقبال: النسخ المجانية المستحقة، وأصناف مجموعات الطالب، والأصناف المختارة والإجمالي', en: 'The Books tab of the reception screen: free copies due, the items of the student’s groups, the selected items and the total' },
  },
  {
    key: 'feat.books.quick-sale', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: quickSale,
    alt: { ar: '«بيع سريع» لمشترٍ من خارج المركز: اسمه وصنفان بأسعارهما والإجمالي', en: 'A quick sale to a buyer from outside the center: the name, two items with their prices and the total' },
  },
  {
    key: 'feat.books.order', role: 'owner', path: (k) => A(`/m/inv-order/${B(k).orders.ready}`), views: DESK, wait: tid(TID.inv.order),
    prepare: orderPage,
    alt: { ar: 'طلب جاهز للاستلام: الطالب والصنف المحجوز، و«تسليم» و«إبلاغ بجاهزية الطلب»', en: 'An order ready for pickup: the student and the reserved item, “Deliver” and “Notify: order ready”' },
  },
  {
    key: 'feat.books.reports', role: 'owner', path: A('/books/reports'), views: DESK, wait: tid(TID.inv.reports),
    prepare: async (k) => { await k.tid(TID.inv.reportTab('sales')).click(); await k.tid(TID.inv.reportRow(0)).waitFor(); await k.settle(); },
    alt: { ar: 'تقرير «المبيعات»: المباع والمجاني والمرتجع والإيرادات لكل صنف', en: 'The Sales report: sold, free and returned copies and the revenue of each item' },
  },
  {
    key: 'feat.books.portal', role: 'public', path: '/portal', views: PHONE, wait: 'body',
    prepare: portalBooks,
    alt: { ar: 'تبويب «كتبي» في البوابة على هاتف ولي الأمر: طلبات الكتب والنسخ المجانية المستلمة', en: 'The My books tab of the portal on a parent’s phone: book orders and the free copies received' },
  },

  /* ================= 35 books-and-handouts */
  {
    key: 'help.books-and-handouts.step1', role: 'owner', path: A('/m/inv-item'), views: DESK, wait: tid(TID.list.table),
    highlights: [{ target: tid('cp-new'), step: 1 }],
    alt: { ar: 'قائمة «الأصناف» وزر «جديد» أعلاها', en: 'The Items list with the New button at the top' },
  },
  {
    key: 'help.books-and-handouts.step2', role: 'owner', path: (k) => A(`/m/inv-item/${item(k, 'physBook')}`), views: DESK, wait: tid(TID.form.root),
    highlights: [{ target: tid(TID.form.field('barcode')), step: 2 }],
    alt: { ar: 'صفحة كتاب: اسم الصنف ونوعه والرمز الشريطي (رقم ISBN) ونوعه والكود والسعر', en: 'A book’s page: its name, kind, barcode (an ISBN) and barcode type, code and price' },
  },
  {
    key: 'help.books-and-handouts.step3', role: 'owner', path: (k) => A(`/m/inv-item/${item(k, 'physHandout')}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => { await scrollMain(k, tid(TID.form.field('freeForEnrolled')), 140); },
    highlights: [{ target: tid(TID.form.field('freeForEnrolled')), step: 3 }, { target: tid(TID.form.field('groupId')), step: 3 }],
    alt: { ar: 'مذكرة بنسخة مجانية للمشتركين، مرتبطة بمجموعة فيزياء الثالث الثانوي', en: 'A handout with a free copy for enrolled students, linked to the Physics Secondary 3 group' },
  },
  {
    key: 'help.books-and-handouts.step6', role: 'owner', path: (k) => A(`/m/inv-item/${item(k, 'physBook')}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => { await k.tid(TID.form.tab('stock')).click(); await k.tid(TID.inv.stockPanel).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.inv.printLabels), step: 6 }],
    alt: { ar: 'تبويب «المخزون» في صفحة الصنف، وزر «طباعة الملصقات»', en: 'The item page’s Stock tab and its Print labels button' },
  },
  {
    key: 'help.books-and-handouts.step7', role: 'owner', path: (k) => `/print/labels?ids=${item(k, 'physBook')},${item(k, 'physHandout')}&copies=6&layout=a4`, views: DESK,
    wait: tid(TID.inv.labelsPage),
    prepare: async (k) => { await k.tid(TID.inv.label(0)).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.inv.labelsLayout), step: 7 }, { target: tid(TID.inv.labelsPrint), step: 7 }],
    alt: { ar: 'صفحة «طباعة الملصقات»: نوع الورق وعدد النسخ وزر «طباعة»، وتحتها الملصقات', en: 'The Print labels page: the paper, the copies and Print, with the labels below' },
  },

  /* ================= 36 books-receiving-and-counts */
  {
    key: 'help.books-receiving-and-counts.step1', role: 'owner', path: A('/books/receive'), views: DESK, wait: tid(TID.inv.receiveScan),
    prepare: receiveLines,
    highlights: [{ target: tid(TID.inv.receiveScan), step: 1 }, { target: tid(TID.inv.receiveSave), step: 2 }],
    alt: { ar: '«استلام بضاعة»: خانة المسح والبحث، والأصناف بكمياتها وتكلفتها، وزر «حفظ إذن الاستلام»', en: 'Receive goods: the scan and search box, the items with their quantities and costs, and Save goods receipt' },
  },
  {
    key: 'help.books-receiving-and-counts.step3', role: 'owner', path: (k) => A(`/m/inv-item/${item(k, 'mathBook')}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => { await k.tid(TID.form.tab('stock')).click(); await k.tid(TID.inv.stockPanel).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.inv.reserved), step: 3 }],
    alt: { ar: 'مخزون صنف: الرصيد والمحجوز لطلبات جاهزة والمتاح ومتوسط التكلفة، وآخر الحركات', en: 'An item’s stock: on hand, reserved for ready orders, available and average cost, with the recent moves' },
  },
  {
    key: 'help.books-receiving-and-counts.step4', role: 'owner', path: (k) => A(`/m/inv-item/${item(k, 'mathHandout')}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => {
      await k.tid(TID.form.tab('stock')).click();
      await k.tid(TID.inv.adjust).click();
      await k.tid(TID.inv.adjustDialog).waitFor();
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid(TID.inv.adjustKind), step: 4 }],
    alt: { ar: 'نافذة «تسوية المخزون»: «تسوية» أو «إعدام تالف»، والكمية والسبب', en: 'The Stock adjustment window: Adjustment or Write off damaged, the quantity and the reason' },
  },
  {
    key: 'help.books-receiving-and-counts.step5', role: 'owner', path: (k) => A(`/books/counts/${B(k).countId}`), views: DESK, wait: tid(TID.inv.countPost),
    highlights: [{ target: tid(TID.inv.countPost), step: 5 }],
    alt: { ar: 'جرد مفتوح: الرصيد عند الفتح والعدد الفعلي لكل صنف، وزر «ترحيل الجرد»', en: 'An open stock count: the stock when opened and the counted quantity of each item, and Post count' },
  },
  {
    key: 'help.books-receiving-and-counts.step6', role: 'owner', path: A('/books/reports'), views: DESK, wait: tid(TID.inv.reports),
    prepare: async (k) => { await k.tid(TID.inv.reportRow(0)).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.inv.reportTab('stock')), step: 6 }],
    alt: { ar: '«تقارير الكتب والمذكرات»: المخزون الحالي لكل صنف وقيمته', en: 'Books and handouts reports: the current stock of each item and its value' },
  },

  /* ================= 37 books-at-the-reception */
  {
    key: 'help.books-at-the-reception.step1', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: async (k) => { await booksTab(k); },
    highlights: [{ target: tid(TID.pos.tab('books')), step: 1 }],
    alt: { ar: 'بطاقة الطالب في شاشة الاستقبال وتبويب «الكتب»: نسخ مجانية مستحقة وأصناف مجموعاته وطلب جاهز', en: 'The student’s card on the reception screen and the Books tab: free copies due, the items of the student’s groups and a ready order' },
  },
  {
    key: 'help.books-at-the-reception.step2', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: basket,
    highlights: [{ target: tid(TID.pos.books.basket), step: 2 }, { target: tid(TID.pos.books.checkout), step: 3 }],
    alt: { ar: 'الأصناف المختارة: نسخة مجانية وكتاب بسعره، والإجمالي وطريقة الدفع وزر «تحصيل وطباعة»', en: 'The selected items: a free copy and a book at its price, the total, the payment method and Collect and print' },
  },
  {
    key: 'help.books-at-the-reception.step4', role: 'owner', path: (k) => `/print/book-slip/${B(k).orders.handover}`, views: DESK, wait: tid(TID.inv.slip),
    crop: { kind: 'selector', selector: tid(TID.inv.slip), pad: 24 },
    hide: ['nav.toolbar'],
    alt: { ar: '«إيصال تسليم كتب ومذكرات»: الطالب والنسخ المجانية وتوقيع المستلم', en: 'The books hand-over slip: the student, the free copies and the receiver’s signature' },
  },
  {
    key: 'help.books-at-the-reception.step5', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: quickSale,
    highlights: [{ target: tid(TID.pos.books.walkInName), step: 5 }, { target: `${tid(TID.pos.books.quickDialog)} ${tid(TID.pos.books.checkout)}`, step: 5 }],
    alt: { ar: 'نافذة «بيع سريع»: اسم المشتري ورقم محموله (اختياريان)، والأصناف الممسوحة وزر «تحصيل وطباعة»', en: 'The Quick sale window: the buyer’s name and mobile (optional), the scanned items and Collect and print' },
  },
  {
    key: 'help.books-at-the-reception.step6', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: async (k) => { await scan(k, await barcodeOf(k, 'mathBook')); await k.tid(TID.pos.books.needCard).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.pos.books.offerQuick), step: 6 }],
    alt: { ar: 'كتاب ممسوح دون بطاقة طالب: «امسح بطاقة الطالب أولًا» وزر «بيع سريع»', en: 'A book scanned with no student card: “Scan the student card first” and Quick sale' },
  },
  {
    key: 'help.books-at-the-reception.step7', role: 'reception', path: '/pos', views: DESK, wait: tid(TID.pos.page),
    prepare: async (k) => { await k.tid(TID.pos.summary).click(); await k.tid(TID.pos.summaryDialog).waitFor(); await k.settle(); },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    alt: { ar: '«ملخص اليوم» لموظف الاستقبال: الإيصالات ومبيعات البيع السريع والنسخ المجانية المسلّمة', en: 'Today’s summary of the front desk: receipts, quick sales and the free copies handed over' },
  },

  /* ================= 38 books-orders-and-returns */
  {
    key: 'help.books-orders-and-returns.step1', role: 'owner', path: (k) => A(`/m/student/${B(k).students.pos}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => { await k.tid(TID.form.tab('books')).click(); await k.tid(TID.inv.studentPanel).waitFor(); await k.tid(TID.inv.preorderNew).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.inv.preorderNew), step: 1 }],
    alt: { ar: 'تبويب «الكتب» في صفحة الطالب: النسخ المجانية المستحقة والطلبات، وزر «طلب جديد»', en: 'The student page’s Books tab: free copies due and the orders, with New order' },
  },
  {
    key: 'help.books-orders-and-returns.step2', role: 'owner', path: (k) => A(`/m/student/${B(k).students.awaiting}`), views: DESK, wait: tid(TID.form.root),
    prepare: async (k) => {
      await k.tid(TID.form.tab('books')).click();
      await k.tid(TID.inv.preorderNew).click();
      await k.tid(TID.inv.preorderDialog).waitFor();
      await k.tid(TID.inv.preorderSearch).fill(k.t('مذكرة الفيزياء', 'Physics handout'));
      await k.tid(TID.inv.preorderSearch).press('Enter');
      await k.tid(TID.inv.preorderResult(item(k, 'phys11Handout'))).click();
      await k.tid(TID.inv.preorderLine(item(k, 'phys11Handout'))).waitFor();
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid(TID.inv.preorderSave), step: 2 }],
    alt: { ar: 'نافذة «طلب جديد»: الصنف وكميته والإجمالي عند التسليم، وزر «حفظ الطلب»', en: 'The New order window: the item, its quantity and the total due at hand-over, with Save order' },
  },
  {
    key: 'help.books-orders-and-returns.step3', role: 'owner', path: (k) => A(`/m/inv-order/${B(k).orders.ready}`), views: DESK, wait: tid(TID.inv.order),
    prepare: orderPage,
    highlights: [{ target: tid(TID.inv.orderDeliver), step: 3 }, { target: tid(TID.inv.orderNotify), step: 3 }],
    alt: { ar: 'طلب «جاهز للاستلام»: زرا «تسليم» و«إبلاغ بجاهزية الطلب»', en: 'An order Ready for pickup: the Deliver and Notify: order ready buttons' },
  },
  {
    key: 'help.books-orders-and-returns.step5', role: 'owner', path: (k) => A(`/m/inv-order/${B(k).orders.sale}`), views: DESK, wait: tid(TID.inv.order),
    prepare: async (k) => {
      await orderPage(k);
      await k.tid(TID.inv.orderReturn).click();
      await k.tid(TID.inv.returnDialog).waitFor();
      await k.page.locator('[data-testid^="inv-return-qty-"]').last().fill('1');
      await k.tid(TID.inv.returnReason).fill(k.t('الطالب لديه نسخة من الكتاب', 'The student already has the book'));
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid(TID.inv.returnRestock), step: 5 }, { target: tid(TID.inv.returnSave), step: 5 }],
    alt: { ar: 'نافذة «إرجاع أصناف»: الكمية المرتجعة، والإعادة للمخزن أو التالف، والسبب وزر «تسجيل الإرجاع»', en: 'The Return items window: the quantity returned, back to stock or damaged, the reason and Save return' },
  },
  {
    key: 'help.books-orders-and-returns.step6', role: 'owner', path: (k) => A(`/m/inv-order/${B(k).orders.returned}`), views: DESK, wait: tid(TID.inv.order),
    prepare: async (k) => { await orderPage(k); await scrollMain(k, tid(TID.inv.order), 80); await noShippingStatuses(k); },
    alt: { ar: 'طلب بعد الإرجاع: المرتجع من كل صنف، وما أُضيف إلى رصيد الطالب', en: 'An order after a return: the quantity returned of each item, and what went to the student’s credit' },
  },
  {
    key: 'help.books-orders-and-returns.step7', role: 'public', path: '/portal', views: PHONE, wait: 'body',
    prepare: portalBooks,
    highlights: [{ target: tid(TID.portal.tab('books')), step: 7 }],
    alt: { ar: '«كتبي» في البوابة على هاتف ولي الأمر: الطلبات بحالاتها والنسخ المجانية المستلمة', en: 'My books in the portal on a parent’s phone: the orders with their status and the free copies received' },
  },

  /* ================= Open Graph */
  og('og.feat.books', { role: 'reception', path: '/pos', wait: tid(TID.pos.page), prepare: basket,
    alt: { ar: 'الكتب والمذكرات في شاشة الاستقبال: نسخة مجانية وكتاب بسعره', en: 'Books and handouts at the reception: a free copy and a book at its price' } }),
  og('og.help.books', { role: 'owner', path: A('/m/inv-item'), wait: tid(TID.list.table),
    alt: { ar: 'الكتب والمذكرات: قائمة الأصناف', en: 'Books and handouts: the items list' } }),
  og('og.landing.books', { role: 'reception', path: '/pos', wait: tid(TID.pos.page), prepare: quickSale,
    alt: { ar: 'بيع سريع للكتب والمذكرات من شاشة الاستقبال', en: 'A quick sale of books and handouts at the reception screen' } }),
];

void DESK;
