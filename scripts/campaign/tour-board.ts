/**
 * The tour's storyboard (Phase 11, docs/PHASE11-PLAN.md «K»; rendered by tour.ts): per chapter of the deck
 * docs/design/copy/tour.md, the screens (the showcase's real shots and clips: the Arabic version uses the Arabic clips
 * where one exists, the English version the English screenshots — every camera written in the Arabic layout's numbers
 * and mirrored for English, as in kit.ts), how long each shows, and which of the deck's captions show on it and when.
 * Free of the renderer's imports, so check.ts and the specs hold it to the deck and the contract.
 */
import { KIOSK_MASKS, type Cam, type Lang, type Pic, type Scene } from './kit.js';
import { TOUR_PLAN, tourDeck, type TourChapterCopy } from './tour-deck.js';

export interface Shot { pic: Pic; cam?: [Cam, Cam]; from?: number; rate?: number }
export interface TourScene extends Shot {
  dur: number;
  /** the English version's own picture (a screenshot where the Arabic one is a clip); cameras in the Arabic layout's numbers */
  en?: Shot;
  /** the deck's captions (1-based) and when they show in the scene */
  caps: { n: number; at: number; to?: number }[];
}
export interface TourChapter { n: number; kind: 'intro' | 'chapter' | 'outro'; scenes: TourScene[] }

const clip = (name: string, view: 'desk' | 'phone', extra: Partial<Pic> = {}): Pic => ({ src: `clip:${name}`, view, device: view === 'desk' ? 'browser' : 'phone', ...extra });
const shot = (key: string, view: 'desk' | 'phone' = 'desk', extra: Partial<Pic> = {}): Pic => ({ src: key, view, device: view === 'desk' ? 'browser' : 'phone', ...extra });
const PHONE: [Cam, Cam] = [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.05 }];
const c2 = (a: [number, number, number], b: [number, number, number]): [Cam, Cam] => [{ cx: a[0], cy: a[1], z: a[2] }, { cx: b[0], cy: b[1], z: b[2] }];

/** Since W1's and W2's merge: their new screens in chapters 2–5, 8, 10, 12 and 13 (docs/CAMPAIGNS.md §3.3). */
export const TOUR: TourChapter[] = [
  { n: 0, kind: 'intro', scenes: [{ dur: 6, pic: shot('feat.dashboard.home'), caps: [] }] },
  {
    n: 1, kind: 'chapter', scenes: [
      // the home page itself (the dashboard clip walks on into a register after its first seconds)
      { dur: 6.5, pic: shot('feat.dashboard.home'), cam: c2([1440, 900, 1.0], [1250, 800, 1.45]), caps: [{ n: 1, at: 0.3, to: 3.3 }, { n: 2, at: 3.3 }] },
      { dur: 5.5, pic: shot('help.create-your-center.step4'), cam: c2([1300, 760, 1.12], [1180, 620, 1.3]), caps: [{ n: 3, at: 0.3 }] },
    ],
  },
  {
    n: 2, kind: 'chapter', scenes: [
      { dur: 4.5, pic: shot('feat.groups-schedules.group'), cam: c2([1300, 800, 1.1], [1250, 1250, 1.5]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 4, pic: shot('feat.groups-schedules.sessions'), cam: c2([1300, 900, 1.15], [1250, 800, 1.45]), caps: [{ n: 2, at: 0.2 }] },
      { dur: 3.5, pic: shot('feat.groups-schedules.teachers'), cam: c2([1300, 700, 1.15], [1250, 650, 1.4]), caps: [{ n: 3, at: 0.2 }] },
    ],
  },
  {
    n: 3, kind: 'chapter', scenes: [
      { dur: 3.5, pic: shot('feat.students.profile'), cam: c2([1300, 800, 1.1], [1300, 750, 1.45]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 3, pic: shot('help.groups-and-schedules.step4'), cam: c2([1440, 800, 1.15], [1440, 700, 1.45]), caps: [{ n: 2, at: 0.2 }] },
      {
        dur: 3, pic: clip('import', 'desk'), from: 0.6, rate: 2.2, cam: c2([640, 400, 1.0], [640, 380, 1.2]),
        en: { pic: shot('help.import-students.step2'), cam: c2([1300, 950, 1.15], [1250, 1050, 1.45]) },
        caps: [{ n: 3, at: 0.2 }],
      },
      { dur: 2.5, pic: shot('feat.import-export.filters'), cam: c2([1300, 900, 1.1], [1350, 800, 1.35]), caps: [{ n: 4, at: 0.2 }] },
    ],
  },
  {
    n: 4, kind: 'chapter', scenes: [
      { dur: 4, pic: shot('feat.attendance.sheet-done'), cam: c2([1300, 800, 1.1], [1150, 700, 1.5]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 3.5, pic: shot('feat.attendance.log'), cam: c2([1300, 800, 1.1], [1250, 700, 1.45]), caps: [{ n: 2, at: 0.2 }] },
      { dur: 3, pic: shot('feat.attendance.cards'), cam: c2([1440, 900, 1.3], [1600, 900, 1.8]), caps: [{ n: 3, at: 0.2 }] },
      {
        dur: 3.5, pic: clip('kiosk-scan', 'desk', { masks: KIOSK_MASKS }), from: 1.5, rate: 1.6, cam: c2([640, 465, 1.6], [640, 465, 1.75]),
        en: { pic: shot('feat.attendance.kiosk'), cam: c2([1440, 820, 1.2], [1440, 800, 1.45]) },
        caps: [{ n: 4, at: 0.2 }],
      },
    ],
  },
  {
    n: 5, kind: 'chapter', scenes: [
      {
        dur: 4, pic: clip('reception-collect', 'desk'), from: 1.2, rate: 1.2, cam: c2([640, 400, 1.05], [560, 470, 1.5]),
        en: { pic: shot('feat.reception.card'), cam: c2([1440, 900, 1.05], [1250, 950, 1.4]) },
        caps: [{ n: 1, at: 0.3 }],
      },
      { dur: 3, pic: shot('feat.reception.receipt', 'desk', { device: 'paper', cut: { x: 48, y: 45, w: 608, h: 1457 }, en: { cut: { x: 46, y: 45, w: 610, h: 1490 } } }), caps: [{ n: 2, at: 0.2 }] },
      { dur: 2.5, pic: shot('feat.reception.marks'), cam: c2([1440, 600, 1.15], [1300, 500, 1.45]), caps: [{ n: 3, at: 0.2 }] },
      { dur: 2.5, pic: shot('feat.reception.summary'), cam: c2([1440, 900, 1.1], [1440, 900, 1.3]), caps: [{ n: 4, at: 0.2 }] },
    ],
  },
  {
    n: 6, kind: 'chapter', scenes: [
      { dur: 5, pic: shot('feat.payments.student'), cam: c2([1300, 900, 1.2], [1250, 1000, 1.6]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 4, pic: shot('feat.payments.overdue'), cam: c2([1250, 900, 1.2], [1250, 850, 1.5]), caps: [{ n: 2, at: 0.2 }] },
      { dur: 3, pic: shot('feat.payments.refund', 'desk', { device: 'paper', cut: { x: 48, y: 45, w: 606, h: 1370 } }), caps: [{ n: 3, at: 0.2 }] },
    ],
  },
  {
    n: 7, kind: 'chapter', scenes: [
      { dur: 4.5, pic: shot('feat.marks.scores'), cam: c2([1250, 900, 1.15], [1250, 1000, 1.6]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 4, pic: shot('feat.marks.exam-sheet'), cam: c2([1250, 900, 1.15], [1200, 1000, 1.5]), caps: [{ n: 2, at: 0.2 }] },
      {
        dur: 3.5, pic: clip('marks-results', 'phone'), from: 4.8,
        en: { pic: shot('feat.marks.results-phone', 'phone'), cam: PHONE },
        caps: [{ n: 3, at: 0.2 }],
      },
    ],
  },
  {
    n: 8, kind: 'chapter', scenes: [
      {
        dur: 6.5, pic: clip('absence-send', 'desk'), from: 0.9, cam: c2([600, 420, 1.15], [740, 520, 2.0]),
        en: { pic: shot('feat.reminders.absences'), cam: c2([1500, 900, 1.25], [1060, 1000, 1.9]) },
        caps: [{ n: 1, at: 0.3, to: 3.4 }, { n: 2, at: 3.4 }],
      },
      { dur: 5.5, pic: shot('feat.dashboard.bell'), cam: c2([1300, 800, 1.1], [1200, 700, 1.55]), caps: [{ n: 3, at: 0.3 }] },
    ],
  },
  {
    n: 9, kind: 'chapter', scenes: [
      { dur: 3.5, pic: shot('feat.whatsapp-business.settings'), cam: c2([1300, 900, 1.1], [1000, 800, 1.45]), caps: [{ n: 1, at: 0.3 }] },
      {
        dur: 5, pic: clip('chat-reply', 'desk'), from: 0.3, cam: c2([640, 420, 1.1], [470, 470, 1.6]),
        en: { pic: shot('feat.whatsapp-chat.inbox'), cam: c2([1180, 900, 1.2], [1000, 900, 1.6]) },
        caps: [{ n: 2, at: 0.2 }],
      },
      { dur: 3.5, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'), cam: PHONE, caps: [{ n: 3, at: 0.2 }] },
    ],
  },
  {
    n: 10, kind: 'chapter', scenes: [
      {
        dur: 5, pic: clip('website-publish', 'desk'), from: 0.3, rate: 1.6, cam: c2([640, 400, 1.05], [600, 380, 1.25]),
        en: { pic: shot('feat.center-website.editor'), cam: c2([1440, 900, 1.05], [1300, 850, 1.35]) },
        caps: [{ n: 1, at: 0.3 }],
      },
      { dur: 4, pic: shot('feat.center-website.public'), cam: c2([1440, 900, 1.04], [1440, 1100, 1.2]), caps: [{ n: 2, at: 0.2 }] },
      { dur: 3, pic: shot('feat.center-address.dns'), cam: c2([1300, 700, 1.15], [1200, 650, 1.45]), caps: [{ n: 3, at: 0.2 }] },
    ],
  },
  {
    n: 11, kind: 'chapter', scenes: [
      {
        dur: 6, pic: clip('portal-signin', 'phone'), from: 0.6, rate: 1.6,
        en: { pic: shot('help.portal.step4', 'phone'), cam: c2([585, 1266, 1], [585, 1100, 1.15]) },
        caps: [{ n: 1, at: 0.3 }],
      },
      { dur: 3.5, pic: shot('feat.portal.student-phone', 'phone'), cam: PHONE, caps: [{ n: 2, at: 0.2 }] },
      { dur: 2.5, pic: shot('feat.portal.settings'), cam: c2([1300, 900, 1.1], [1200, 850, 1.35]), caps: [{ n: 3, at: 0.2 }] },
    ],
  },
  {
    n: 12, kind: 'chapter', scenes: [
      { dur: 4, pic: shot('feat.learning.course'), cam: c2([1300, 900, 1.15], [1150, 1000, 1.5]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 4, pic: shot('feat.learning.bank'), cam: c2([1300, 900, 1.15], [1150, 850, 1.5]), caps: [{ n: 2, at: 0.2 }] },
      {
        dur: 8, pic: clip('learn-player', 'phone'), from: 0.6, cam: c2([296, 640, 1], [296, 500, 1.55]),
        en: { pic: shot('feat.learning.player', 'phone'), cam: c2([585, 1266, 1], [585, 1000, 1.5]) },
        caps: [{ n: 3, at: 0.2, to: 4 }, { n: 4, at: 4 }],
      },
    ],
  },
  {
    n: 13, kind: 'chapter', scenes: [
      { dur: 5.5, pic: shot('feat.roles.roles'), cam: c2([1150, 900, 1.2], [800, 1000, 1.75]), caps: [{ n: 1, at: 0.3 }] },
      { dur: 4.5, pic: shot('feat.import-export.groups'), cam: c2([1300, 600, 1.15], [1250, 550, 1.45]), caps: [{ n: 2, at: 0.2 }] },
    ],
  },
  {
    n: 14, kind: 'chapter', scenes: [
      { dur: 10, pic: shot('feat.subscription.checkout'), cam: c2([1300, 900, 1.0], [1190, 800, 1.5]), caps: [{ n: 1, at: 0.3, to: 3.4 }, { n: 2, at: 3.4, to: 6.7 }, { n: 3, at: 6.7 }] },
    ],
  },
  { n: 15, kind: 'outro', scenes: [{ dur: 6, pic: shot('feat.dashboard.home'), caps: [] }] },
];

/* ------------------------------------------------------------------------------------------------ the storyboard's checks */

/** The storyboard against the contract and the deck: every chapter's length, every deck caption shown, every caption inside its scene. */
export function tourStoryboardProblems(deck: TourChapterCopy[] = tourDeck()): string[] {
  const p: string[] = [];
  if (TOUR.map((c) => c.n).join() !== TOUR_PLAN.map((_, i) => i).join()) p.push('tour.ts: the chapters are not 0–15 in order');
  for (const ch of TOUR) {
    const total = ch.scenes.reduce((a, s) => a + s.dur, 0);
    if (Math.abs(total - (TOUR_PLAN[ch.n] ?? 0)) > 0.01) p.push(`tour.ts chapter ${ch.n}: ${total} s, the contract says ${TOUR_PLAN[ch.n]} s`);
    const copy = deck.find((d) => d.n === ch.n);
    if (!copy) { p.push(`tour.ts chapter ${ch.n}: not in tour.md`); continue; }
    if (ch.kind !== 'chapter') continue;
    const shown = ch.scenes.flatMap((s) => s.caps.map((c) => c.n));
    for (let i = 1; i <= copy.caps.length; i++) if (!shown.includes(i)) p.push(`tour.ts chapter ${ch.n}: caption ${i} of tour.md is never shown`);
    for (const n of shown) if (n < 1 || n > copy.caps.length) p.push(`tour.ts chapter ${ch.n}: caption ${n} is not in tour.md`);
    for (const s of ch.scenes) for (const c of s.caps) if (c.at < 0 || c.at >= s.dur || (c.to != null && (c.to <= c.at || c.to > s.dur))) p.push(`tour.ts chapter ${ch.n}: caption ${c.n} outside its scene`);
  }
  return p;
}

/** The kit.js scenes of one chapter in one language. */
export function scenesOf(ch: TourChapter, copy: TourChapterCopy, lang: Lang): Scene[] {
  if (ch.kind === 'intro') return [{ kind: 'hook', dur: ch.scenes[0]!.dur, title: copy.title, sub: copy.caps[0] }];
  if (ch.kind === 'outro') return [{ kind: 'end', dur: ch.scenes[0]!.dur }];
  return ch.scenes.map((s): Scene => {
    const v = lang === 'en' && s.en ? { ...s, ...s.en } : s;
    // an English picture of its own: its camera is written in the Arabic layout's numbers (kit.js mirrors it)
    return {
      kind: 'pic', dur: s.dur, pic: v.pic, cam: v.cam, from: v.from, rate: v.rate,
      caps: s.caps.map((c) => ({ at: c.at, to: c.to, text: copy.caps[c.n - 1]! })),
    };
  });
}

/** The SRT cues of a language: every caption (the intro's and the outro's title with their line) at its time. */
export function srtOf(lang: Lang, deck = tourDeck()): string {
  const cues: { a: number; b: number; text: string }[] = [];
  let t0 = 0;
  for (const ch of TOUR) {
    const copy = deck.find((d) => d.n === ch.n)!;
    const total = ch.scenes.reduce((a, s) => a + s.dur, 0);
    if (ch.kind !== 'chapter') cues.push({ a: t0 + 0.3, b: t0 + total - 0.3, text: `${copy.title[lang]}\n${copy.caps[0]?.[lang] ?? ''}`.trim() });
    else {
      let s0 = t0;
      for (const s of ch.scenes) {
        for (const c of s.caps) cues.push({ a: s0 + c.at, b: Math.min(s0 + (c.to ?? s.dur), t0 + total - 0.3), text: copy.caps[c.n - 1]![lang] });
        s0 += s.dur;
      }
    }
    t0 += total;
  }
  const ts = (x: number) => {
    const ms = Math.round(x * 1000);
    const p2 = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${p2(Math.floor(ms / 3600000))}:${p2(Math.floor(ms / 60000) % 60)}:${p2(Math.floor(ms / 1000) % 60)},${p2(ms % 1000, 3)}`;
  };
  return `${cues.map((c, i) => `${i + 1}\n${ts(c.a)} --> ${ts(c.b)}\n${c.text}\n`).join('\n')}`;
}
