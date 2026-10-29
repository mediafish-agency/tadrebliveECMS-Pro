import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TOUR_STATE, tourForUrl, type TourState } from '@ecms/shared';
import { STAFF_TOURS } from './defs';
import { WELCOME_TOUR } from './defs/welcome';
import { autoDecision, outsideShell, tourWatches } from './tour-pages';

const fresh = (): TourState => ({ ...DEFAULT_TOUR_STATE, seen: {} });
const CARDS = STAFF_TOURS.find((d) => d.id === 'cards')!;

describe('«الجولة الإرشادية» — the pages the automatic tours watch', () => {
  it('watches the shell\'s pages, the reception screen and the student cards; never the kiosk, the portal or other print pages', () => {
    for (const url of ['/', '/m/student', '/m/student/12', '/settings/center/identity', '/pos', '/print/cards', '/print/cards?groupId=3', '/print/cards?ids=1,2']) {
      expect(tourWatches(url), url).toBe(true);
    }
    for (const url of ['/kiosk', '/portal', '/portal/s/1', '/login', '/app', '/print/receipt/5', '/print/refund/2', '/print/learning/quiz/1', '/print/cardsx']) {
      expect(tourWatches(url), url).toBe(false);
    }
  });

  it('the student cards are outside the shell, the shell\'s pages are not', () => {
    expect(outsideShell('/print/cards?groupId=3')).toBe(true);
    expect(outsideShell('/m/group/3')).toBe(false);
    expect(outsideShell('/print/receipt/5')).toBe(false);
  });

  it('the cards tour is the screen tour of /print/cards and starts by itself there (the page waits for a card)', () => {
    expect(tourForUrl(STAFF_TOURS, 'staff', '/print/cards?groupId=3')?.id).toBe('cards');
    const d = autoDecision(fresh(), WELCOME_TOUR, CARDS, false);
    expect(d).toEqual({ show: 'page' });
  });

  it('outside the shell never the welcome tour or the invitation (they need its «؟» and side menu); inside, the welcome first', () => {
    expect(autoDecision(fresh(), WELCOME_TOUR, CARDS, true)).toEqual({ show: 'welcome' });
    expect(autoDecision({ auto: false, invite: 'pending', seen: {} }, WELCOME_TOUR, CARDS, false)).toBeNull();
    expect(autoDecision({ auto: false, invite: 'pending', seen: {} }, WELCOME_TOUR, CARDS, true)).toEqual({ show: 'invite' });
    // seen, or automatic tours off: nothing
    expect(autoDecision({ auto: true, seen: { cards: { v: CARDS.version, s: 'done' } } }, null, CARDS, false)).toBeNull();
    expect(autoDecision({ auto: false, seen: {} }, null, CARDS, false)).toBeNull();
  });

  it('the cards page creates TourService itself (a new tab: no shell has created it), and only the service', () => {
    const src = readFileSync(new URL('../../features/pos/cards/cards.page.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/inject\(TourService\)/);
    // the engine stays a lazy chunk: never imported by the page
    expect(src).not.toMatch(/tour-engine/);
  });
});
