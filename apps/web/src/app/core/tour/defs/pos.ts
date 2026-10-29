import { TID } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «شاشة الاستقبال» (/pos, full screen; help 05, 06 and 30). Runs by itself on the first visit while no student is open
 * (the POS registers itself busy during a collection: TourService.setBusy). The card and tabs steps point at the
 * student's card when one is open, else they explain it on a centered card.
 */
export const POS_TOUR = defineTour({
  id: 'pos',
  // 2: «مسح بالكاميرا», «الكتب» and «بيع سريع» (tour-int); 3: the shift and «إيرادات ومصروفات أخرى» (ACC-1); no reshow
  version: 3,
  surface: 'pos',
  kind: 'screen',
  route: '/pos',
  help: '/help/reception/collect-and-receipts',
  ready: TID.pos.scan,
  steps: [
    { id: 'scan', anchors: [TID.pos.scan], placement: 'bottom' },
    // «مسح بالكاميرا»: only where the browser has a camera API (cameraOk), skipped elsewhere
    { id: 'camera', anchors: [TID.pos.camera], placement: 'bottom' },
    { id: 'byName', anchors: [TID.pos.nameSearch], placement: 'bottom' },
    { id: 'card', anchors: [TID.pos.card], orCenter: true, placement: 'end' },
    { id: 'collect', anchors: [TID.pos.amount, TID.pos.tab('collect')], orCenter: true, perms: ['payment:collect'], placement: 'start' },
    { id: 'tabs', anchors: [TID.pos.tab('attendance'), TID.pos.tab('marks')], orCenter: true, perms: ['attendance:mark', 'exam:mark'], placement: 'bottom' },
    // «الكتب» (canSellBooks: book:sell; its tab shows once a student is open)
    { id: 'books', anchors: [TID.pos.tab('books')], orCenter: true, perms: ['book:sell'], placement: 'bottom' },
    // «الحسابات» (ACC-1): the shift chip and, beside it, «إيرادات ومصروفات أخرى» — shown once the center's accounting started
    { id: 'shift', anchors: [TID.pos.shift.chip, TID.pos.cash.button], perms: ['cash:shift', 'expense:create', 'income:create'], placement: 'bottom' },
    { id: 'summary', anchors: [TID.pos.summary], placement: 'bottom' },
    // «بيع سريع» (canSellPaidBooks: book:sell and payment:collect; skipped when its button is not there)
    { id: 'quickSale', anchors: [TID.pos.books.quickSale], perms: ['book:sell'], placement: 'bottom' },
    { id: 'settings', anchors: [TID.pos.settings], placement: 'bottom' },
    { id: 'fullscreen', anchors: [TID.pos.fullscreen], placement: 'bottom' },
  ],
});
