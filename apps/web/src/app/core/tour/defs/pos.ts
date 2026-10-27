import { TID } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «شاشة الاستقبال» (/pos, full screen; help 05, 06 and 30). Runs by itself on the first visit while no student is open
 * (the POS registers itself busy during a collection: TourService.setBusy). The card and tabs steps point at the
 * student's card when one is open, else they explain it on a centered card.
 */
export const POS_TOUR = defineTour({
  id: 'pos',
  version: 1,
  surface: 'pos',
  kind: 'screen',
  route: '/pos',
  help: '/help/reception/collect-and-receipts',
  ready: TID.pos.scan,
  steps: [
    { id: 'scan', anchors: [TID.pos.scan], placement: 'bottom' },
    { id: 'byName', anchors: [TID.pos.nameSearch], placement: 'bottom' },
    { id: 'card', anchors: [TID.pos.card], orCenter: true, placement: 'end' },
    { id: 'collect', anchors: [TID.pos.amount, TID.pos.tab('collect')], orCenter: true, perms: ['payment:collect'], placement: 'start' },
    { id: 'tabs', anchors: [TID.pos.tab('attendance'), TID.pos.tab('marks')], orCenter: true, perms: ['attendance:mark', 'exam:mark'], placement: 'bottom' },
    { id: 'summary', anchors: [TID.pos.summary], placement: 'bottom' },
    { id: 'settings', anchors: [TID.pos.settings], placement: 'bottom' },
    { id: 'fullscreen', anchors: [TID.pos.fullscreen], placement: 'bottom' },
  ],
});
