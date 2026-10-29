import { TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «الكتب والمذكرات» (inventory phase 1; docs/INVENTORY.md; help 35–38). Its own pages: «استلام بضاعة», «الجرد» and
 * «التقارير». The items, orders, moves and suppliers are engine lists (`/m/inv-*`: the `list` tour with each model's
 * line, `list.intro.<model>`). Never a teacher-limited user's (navCan); the menu's rules: stock:manage for receiving,
 * stock:manage or inv-count:read for the counts, inv-item:read for the reports.
 */
const HELP_STOCK = '/help/books/books-receiving-and-counts';

/** «استلام بضاعة» (/books/receive; help 36 §1–§2): scan or search, the lines, the receipt's details, «حفظ إذن الاستلام». */
export const BOOKS_RECEIVE_TOUR = defineTour({
  id: 'books-receive',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/books/receive',
  perms: ['stock:manage'],
  help: HELP_STOCK,
  ready: TID.inv.receiveScan,
  steps: [
    { id: 'scan', anchors: [TID.inv.receiveScan], placement: 'bottom' },
    { id: 'lines', anchors: [TID.inv.receiveLines], placement: 'auto' },
    { id: 'details', anchors: [TID.inv.receiveReference], placement: 'top' },
    { id: 'save', anchors: [TID.inv.receiveSave], placement: 'top' },
  ],
});

/** «الجرد» (/books/counts; help 36 §5): «جرد جديد», the counts, then a count's «ترحيل الجرد». */
export const BOOKS_COUNTS_TOUR = defineTour({
  id: 'books-counts',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/books/counts',
  perms: ['stock:manage', 'inv-count:read'],
  help: HELP_STOCK,
  ready: TID.inv.counts,
  steps: [
    // only for those who manage the stock (canManageStock)
    { id: 'new', anchors: [TID.inv.countNew], perms: ['stock:manage'], placement: 'bottom' },
    // the first count of the list (skipped while there is none)
    { id: 'open', anchors: [TID.list.row(0), TID.list.cards], placement: 'bottom' },
    centerStep('post'),
  ],
});

/** «التقارير» (/books/reports; help 36 §6): the reports, the period of the dated ones, the rows. */
export const BOOKS_REPORTS_TOUR = defineTour({
  id: 'books-reports',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/books/reports',
  perms: ['inv-item:read'],
  help: HELP_STOCK,
  ready: TID.inv.reportTab('stock'),
  steps: [
    { id: 'kinds', anchors: [TID.inv.reportTab('stock')], placement: 'bottom' },
    // «المبيعات» only for money rights (canSeeBookSales): its tab is not there otherwise, and the step is skipped
    { id: 'sales', anchors: [TID.inv.reportTab('sales')], placement: 'bottom' },
    { id: 'low', anchors: [TID.inv.reportTab('low')], placement: 'bottom' },
    // the period shows on the dated reports (sales, free copies, moves)
    { id: 'period', anchors: [TID.inv.reportFrom], placement: 'bottom' },
    { id: 'rows', anchors: [TID.inv.reportRow(0)], placement: 'top' },
  ],
});

export const BOOKS_TOURS: readonly TourDef[] = [BOOKS_RECEIVE_TOUR, BOOKS_COUNTS_TOUR, BOOKS_REPORTS_TOUR];
