import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import type { AnyQuestionAnswer, AttemptReview, LrnDoc, LrnDocMedia, NumericKey, TextMatchMode } from '@ecms/shared';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { CHOICE_LETTERS, blankOf, blankRight, clozeBlanks, isAnswered, numericKeyText, numericOf, pairOf, textOf } from './learn-model';
import { LEARN_P3_TID } from './learn-p3-tids';
import { LEARN_STYLES } from './learn-ui';

type ReviewItem = AttemptReview['items'][number];
type TextKey = { texts: string[]; match: TextMatchMode };

/**
 * OWNER: L-T (Phase 9b quiz2). One P3 item in the review (learn-review.page.ts; docs/PHASE9-LMS-PLAN.md §8.5): the
 * learner's answer per type — the number with its unit, the short text, each blank, each prompt's chosen option, the
 * order, the essay drawn — and, in the full review only (`answer` present), the key in the learner's places: the
 * number «9.8 ± 0.1 م/ث²» (a relative tolerance as a percent), the accepted texts, each blank's accepted texts, each
 * prompt's right option, the right order, the essay's guide. Per-part marks (a blank, a pair, a place) only with the key.
 * The verdict, a grader's score and note stay with the page (any type may carry them).
 */
@Component({
  selector: 'ecms-learn-p3-review',
  imports: [TranslocoDirective, TuiIcon, LrnContent, ...I18N_PIPES],
  template: `
    <div class="p3r" *transloco="let t" [attr.data-type]="item().type">
      @switch (item().type) {
        @case ('numeric') {
          <p class="line" [attr.data-testid]="TID.answer" [attr.data-type]="item().type">
            <span class="lbl">{{ t('portal.learn.review.yourAnswer') }}:</span>
            @if (answered()) {
              <bdi dir="ltr" class="num val">{{ ltr(numeric().number) }}</bdi>
              @if (numeric().unit) { <bdi class="val">{{ numeric().unit }}</bdi> }
            } @else {
              <span class="muted">{{ t('portal.learn.review.unanswered') }}</span>
            }
          </p>
          @if (numericKey(); as k) {
            <p class="line key" [attr.data-testid]="TID.key">
              <span class="lbl">{{ t('portal.learn.review.rightAnswer') }}:</span>
              @for (x of k.numeric; track $index; let lastKey = $last) {
                <span class="val">
                  <bdi dir="ltr" class="num">{{ keyNumber(x) }}</bdi>
                  @if (k.unit?.required && k.unit?.accepted?.[0]; as u) { <bdi>{{ u }}</bdi> }
                </span>
                @if (!lastKey) { <span class="muted">{{ t('portal.learn.p3.or') }}</span> }
              }
            </p>
          }
        }
        @case ('short_text') {
          <p class="line" [attr.data-testid]="TID.answer" [attr.data-type]="item().type">
            <span class="lbl">{{ t('portal.learn.review.yourAnswer') }}:</span>
            @if (answered()) { <bdi dir="auto" class="val">{{ text() }}</bdi> } @else { <span class="muted">{{ t('portal.learn.review.unanswered') }}</span> }
          </p>
          @if (textKey(); as k) {
            <div class="line key" [attr.data-testid]="TID.key">
              <span class="lbl">{{ t('portal.learn.p3.accepted') }}:</span>
              <ul class="chips" role="list">@for (x of k.texts; track $index) { <li class="chip"><bdi dir="auto">{{ x }}</bdi></li> }</ul>
            </div>
          }
        }
        @case ('cloze') {
          <ul class="rows" role="list" [attr.data-testid]="TID.answer" [attr.data-type]="item().type">
            @for (b of blanks(); track b.id) {
              <li class="row" [attr.data-testid]="TID.blank" [attr.data-blank]="b.id" [attr.data-right]="blankKey(b.id) ? blankIsRight(b.id) : null">
                <span class="lbl">{{ t('portal.learn.p3.blank', { n: (b.n | num) }) }}:</span>
                @if (blank(b.id).trim()) { <bdi dir="auto" class="val">{{ blank(b.id) }}</bdi> } @else { <span class="muted">{{ t('portal.learn.review.unanswered') }}</span> }
                @if (blankKey(b.id); as k) {
                  <span class="mark" [class.ok]="blankIsRight(b.id)">
                    <tui-icon [icon]="blankIsRight(b.id) ? '@tui.check' : '@tui.x'" aria-hidden="true" />
                    <span class="sr-only">{{ t(blankIsRight(b.id) ? 'portal.learn.review.right' : 'portal.learn.review.wrong') }}</span>
                  </span>
                  <span class="key-part" [attr.data-testid]="TID.key">
                    <span class="lbl">{{ t('portal.learn.p3.accepted') }}:</span>
                    <ul class="chips" role="list">@for (x of k.texts; track $index) { <li class="chip"><bdi dir="auto">{{ x }}</bdi></li> }</ul>
                  </span>
                }
              </li>
            }
          </ul>
        }
        @case ('matching') {
          <ol class="rows" role="list" [attr.data-testid]="TID.answer" [attr.data-type]="item().type">
            @for (p of item().prompts ?? []; track p.id; let i = $index) {
              <li class="row pair" [attr.data-testid]="TID.pair" [attr.data-prompt]="p.id" [attr.data-right]="pairsKey() ? pairIsRight(p.id) : null">
                <span class="no num" aria-hidden="true">{{ i + 1 | num }}</span>
                <ecms-lrn-content class="doc" [doc]="p.doc" [docMedia]="docMedia()" [compact]="true" />
                <span class="picks">
                  <span><span class="lbl">{{ t('portal.learn.review.yourAnswer') }}:</span>
                    @if (pair(p.id)) { <strong class="val">{{ letterOf(pair(p.id)) }}</strong> } @else { <span class="muted">{{ t('portal.learn.review.unanswered') }}</span> }</span>
                  @if (pairsKey(); as k) {
                    <span class="mark" [class.ok]="pairIsRight(p.id)">
                      <tui-icon [icon]="pairIsRight(p.id) ? '@tui.check' : '@tui.x'" aria-hidden="true" />
                      <span class="sr-only">{{ t(pairIsRight(p.id) ? 'portal.learn.review.right' : 'portal.learn.review.wrong') }}</span>
                    </span>
                    <span class="key-part" [attr.data-testid]="TID.key"><span class="lbl">{{ t('portal.learn.review.rightAnswer') }}:</span>
                      <strong class="val">{{ k.pairs[p.id] ? letterOf(k.pairs[p.id]!) : '—' }}</strong></span>
                  }
                </span>
              </li>
            }
          </ol>
          <h2 class="small sub-title" [id]="base() + '-options'">{{ t('portal.learn.p3.options') }}</h2>
          <ul class="rows" role="list" [attr.aria-labelledby]="base() + '-options'">
            @for (c of item().choices; track c.id; let k = $index) {
              <li class="row opt"><span class="letter">{{ letter(k) }}</span>
                <ecms-lrn-content class="doc" [doc]="c.doc" [docMedia]="docMedia()" [compact]="true" /></li>
            }
          </ul>
        }
        @case ('ordering') {
          <section class="block" [attr.data-testid]="TID.answer" [attr.data-type]="item().type" [attr.aria-labelledby]="base() + '-mine'">
            <h2 class="small sub-title" [id]="base() + '-mine'">{{ t('portal.learn.p3.yourOrder') }}</h2>
            @if (myOrder().length) {
              <ol class="rows" role="list">
                @for (cid of myOrder(); track cid; let i = $index) {
                  <li class="row" [attr.data-testid]="TID.order" [attr.data-choice]="cid" [attr.data-right]="orderKey() ? orderKey()![i] === cid : null">
                    <span class="no num" aria-hidden="true">{{ i + 1 | num }}</span>
                    <ecms-lrn-content class="doc" [doc]="docOf(cid)" [docMedia]="docMedia()" [compact]="true" />
                    @if (orderKey(); as k) {
                      <span class="mark" [class.ok]="k[i] === cid">
                        <tui-icon [icon]="k[i] === cid ? '@tui.check' : '@tui.x'" aria-hidden="true" />
                        <span class="sr-only">{{ t(k[i] === cid ? 'portal.learn.review.right' : 'portal.learn.review.wrong') }}</span>
                      </span>
                    }
                  </li>
                }
              </ol>
            } @else {
              <p class="muted">{{ t('portal.learn.review.unanswered') }}</p>
            }
          </section>
          @if (orderKey(); as k) {
            <section class="block key" [attr.data-testid]="TID.key" [attr.aria-labelledby]="base() + '-right'">
              <h2 class="small sub-title" [id]="base() + '-right'">{{ t('portal.learn.p3.rightOrder') }}</h2>
              <ol class="rows" role="list">
                @for (cid of k; track cid; let i = $index) {
                  <li class="row"><span class="no num" aria-hidden="true">{{ i + 1 | num }}</span>
                    <ecms-lrn-content class="doc" [doc]="docOf(cid)" [docMedia]="docMedia()" [compact]="true" /></li>
                }
              </ol>
            </section>
          }
        }
        @case ('essay') {
          <section class="block" [attr.data-testid]="TID.answer" [attr.data-type]="item().type" [attr.aria-labelledby]="base() + '-essay'">
            <h2 class="small sub-title" [id]="base() + '-essay'">{{ t('portal.learn.review.yourAnswer') }}</h2>
            @if (essayDoc(); as d) {
              <div class="essay"><ecms-lrn-content [doc]="d" [compact]="true" /></div>
            } @else {
              <p class="muted">{{ t('portal.learn.review.unanswered') }}</p>
            }
          </section>
          @if (guide(); as g) {
            <section class="block key" [attr.data-testid]="TID.guide" [attr.aria-labelledby]="base() + '-guide'">
              <h2 class="small sub-title" [id]="base() + '-guide'">{{ t('portal.learn.p3.guide') }}</h2>
              <div class="essay"><ecms-lrn-content [doc]="g" [docMedia]="docMedia()" [compact]="true" /></div>
            </section>
          }
        }
      }
    </div>
  `,
  styles: `
    ${LEARN_STYLES}
    .p3r { display: flex; flex-direction: column; gap: 10px; }
    .line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin: 0; line-height: 1.8; }
    .lbl { color: var(--ecms-text-2); font-size: 14px; }
    .val { font-weight: 600; overflow-wrap: anywhere; }
    .key { color: var(--ecms-ok); }
    .key .lbl { color: var(--ecms-ok); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-block-size: 44px; padding: 8px 12px; box-sizing: border-box;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .row[data-right='true'] { border-color: var(--ecms-ok); }
    .row.opt { border-style: dashed; }
    .row .doc { flex: 1 1 160px; min-inline-size: 0; }
    .picks { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
    .key-part { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; color: var(--ecms-ok); }
    .key-part .lbl { color: var(--ecms-ok); }
    .mark { display: inline-grid; place-items: center; inline-size: 24px; block-size: 24px; border-radius: 50%; background: var(--ecms-warn-bg); color: var(--ecms-warn);
      tui-icon { font-size: 16px; } }
    .mark.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .no { display: inline-grid; place-items: center; min-inline-size: 28px; block-size: 28px; padding-inline: 4px; box-sizing: border-box; border-radius: 999px;
      background: var(--ecms-surface-2); font-weight: 700; font-size: 14px; }
    .letter { flex: none; font-weight: 700; min-inline-size: 1.4em; text-align: center; }
    .chips { list-style: none; margin: 0; padding: 0; display: inline-flex; flex-wrap: wrap; gap: 4px; }
    .chip { padding: 0 10px; border-radius: 999px; line-height: 26px; font-weight: 600; background: var(--ecms-ok-bg); color: var(--ecms-ok); overflow-wrap: anywhere; }
    .block { display: flex; flex-direction: column; gap: 6px; }
    .sub-title { margin: 0; font-weight: 700; color: var(--ecms-text-2); }
    .key .sub-title { color: var(--ecms-ok); }
    .essay { padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); overflow-wrap: anywhere; color: var(--ecms-text); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnP3Review {
  protected readonly TID = LEARN_P3_TID.review;
  private readonly i18n = inject(I18nService);

  readonly item = input.required<ReviewItem>();
  readonly docMedia = input<LrnDocMedia | null>(null);

  protected readonly base = computed(() => `learn-r-${this.item().itemNo}`);
  protected readonly answered = computed(() => isAnswered(this.item().response));
  protected readonly numeric = computed(() => numericOf(this.item().response));
  protected readonly text = computed(() => textOf(this.item().response));
  protected readonly blanks = computed(() => clozeBlanks(this.item().stem));
  protected readonly myOrder = computed(() => {
    const r = this.item().response;
    return r && 'order' in r ? r.order : [];
  });
  protected readonly essayDoc = computed<LrnDoc | null>(() => {
    const r = this.item().response;
    return r && 'doc' in r && isAnswered(r) ? r.doc : null;
  });

  private readonly key = computed<AnyQuestionAnswer | undefined>(() => this.item().answer);
  protected readonly numericKey = computed(() => {
    const k = this.key();
    return k && 'numeric' in k ? (k as { numeric: NumericKey[]; unit: { accepted: string[]; required: boolean } | null }) : null;
  });
  protected readonly textKey = computed(() => {
    const k = this.key();
    return k && 'texts' in k ? (k as TextKey) : null;
  });
  private readonly blanksKey = computed(() => {
    const k = this.key();
    return k && 'blanks' in k ? (k.blanks as Record<string, TextKey>) : null;
  });
  protected readonly pairsKey = computed(() => {
    const k = this.key();
    return k && 'pairs' in k ? (k as { pairs: Record<string, string> }) : null;
  });
  protected readonly orderKey = computed(() => {
    const k = this.key();
    return k && 'order' in k ? k.order : null;
  });
  protected readonly guide = computed(() => {
    const k = this.key();
    return k && 'manual' in k ? k.guide : null;
  });

  protected ltr(s: string): string {
    return ltrNumber(s);
  }

  /** «9.8 ± 0.1» / «9.8 ± 5%» in the reader's numerals (an LTR island in the template). */
  protected keyNumber(x: NumericKey): string {
    const nf = new Intl.NumberFormat(this.i18n.locale(), { maximumFractionDigits: 6 });
    const s = numericKeyText(x, (n) => nf.format(n));
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  protected blank(id: string): string {
    return blankOf(this.item().response, id);
  }

  protected blankKey(id: string): TextKey | null {
    return this.blanksKey()?.[id] ?? null;
  }

  protected blankIsRight(id: string): boolean {
    return blankRight(this.blank(id), this.blankKey(id) ?? undefined);
  }

  protected pair(prompt: string): string {
    return pairOf(this.item().response, prompt);
  }

  protected pairIsRight(prompt: string): boolean {
    const k = this.pairsKey();
    return !!k && !!this.pair(prompt) && k.pairs[prompt] === this.pair(prompt);
  }

  protected docOf(cid: string): LrnDoc | null {
    return this.item().choices.find((c) => c.id === cid)?.doc ?? null;
  }

  protected letter(i: number): string {
    return CHOICE_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  /** An option's letter from its place (c3 → ج / C). */
  protected letterOf(place: string): string {
    const i = this.item().choices.findIndex((c) => c.id === place);
    return i < 0 ? '—' : this.letter(i);
  }
}
