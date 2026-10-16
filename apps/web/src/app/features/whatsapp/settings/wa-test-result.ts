import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { WA_TID, type WaQuality } from '@ecms/shared';
import { AppDatePipe, NumPipe } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import type { WaTestView } from '../wa-settings.store';
import { WA_TEST_CHECKS, firstFailedCheck, testFailureText, tierCount, tokenAppInfo, type WaTestCheck } from '../wa-settings.model';

const QUALITY_TONE: Record<WaQuality, string> = { GREEN: 'ok', YELLOW: 'warn', RED: 'bad', UNKNOWN: 'muted' };

/**
 * OWNER: W1 (Phase 5). The answer of «اختبار الاتصال»: passed or why not (WA_ERRORS' text of the first failing check), the
 * five checks in the test's order (✓ passed, ✗ the one that failed, – not reached), then what Meta says of the number:
 * the display number, the verified name, the quality rating, the messaging limit, the registration, the token's expiry
 * and its permissions. A test of typed (unsaved) details says that «حفظ» keeps them.
 */
@Component({
  selector: 'ecms-wa-test-result',
  imports: [TranslocoPipe, TuiIcon, AppDatePipe, NumPipe],
  template: `
    @let r = view().result;
    <div class="result" [class.ok]="r.ok" [class.bad]="!r.ok" role="status" [attr.data-testid]="TID.testResult" [attr.data-ok]="r.ok">
      <p class="head">
        <tui-icon [icon]="r.ok ? '@tui.circle-check' : '@tui.circle-alert'" />
        <span>
          <strong>{{ (r.ok ? 'whatsapp.test.ok' : 'whatsapp.test.failed') | transloco }}</strong>
          @if (!r.ok && why()) { <span class="why">{{ why() }}</span> }
        </span>
      </p>
      @if (view().typed && r.ok) { <p class="typed"><tui-icon icon="@tui.info" />{{ 'whatsapp.test.typed' | transloco }}</p> }
      @if (otherApp(); as a) {
        <p class="typed" [attr.data-testid]="TID.testResult + '-token-app'"><tui-icon icon="@tui.info" />{{ 'whatsapp.test.tokenOtherApp' | transloco: a }}</p>
      }
      <ul class="checks">
        @for (c of checks; track c) {
          @let st = checkState(c);
          <li [attr.data-check]="c" [attr.data-state]="st">
            <tui-icon [icon]="st === 'pass' ? '@tui.check' : st === 'fail' ? '@tui.x' : '@tui.minus'" />
            <span>{{ 'whatsapp.test.checks.' + c | transloco }}</span>
          </li>
        }
      </ul>
      @if (r.phone; as p) {
        <dl class="kv facts">
          <dt>{{ 'whatsapp.test.displayPhone' | transloco }}</dt><dd><bdi dir="ltr">{{ p.displayPhone }}</bdi></dd>
          @if (p.verifiedName) { <dt>{{ 'whatsapp.test.verifiedName' | transloco }}</dt><dd><bdi>{{ p.verifiedName }}</bdi></dd> }
          @if (p.quality) {
            <dt>{{ 'whatsapp.test.quality' | transloco }}</dt>
            <dd><span class="tone" [attr.data-tone]="qualityTone(p.quality)"><span class="dot" aria-hidden="true"></span>{{ 'whatsapp.quality.' + p.quality | transloco }}</span></dd>
          }
          @if (tier(p.tier); as n) {
            <dt>{{ 'whatsapp.test.tier' | transloco }}</dt>
            <dd>{{ n === 'unlimited' ? ('whatsapp.tier.unlimited' | transloco) : ('whatsapp.tier.n' | transloco: { n: (n | num) }) }}</dd>
          }
          <dt>{{ 'whatsapp.test.registration' | transloco }}</dt>
          <dd [class.warn]="!p.registered">{{ (p.registered ? 'whatsapp.test.registered' : 'whatsapp.test.unregistered') | transloco }}</dd>
          <dt>{{ 'whatsapp.test.expires' | transloco }}</dt>
          <dd>{{ r.tokenExpiresAt ? (r.tokenExpiresAt | appDate: 'datetime') : ('whatsapp.test.never' | transloco) }}</dd>
        </dl>
      }
      @if (r.scopes.length) {
        <div class="scopes">
          <span class="field-label">{{ 'whatsapp.test.scopes' | transloco }}</span>
          <span class="scope-list">@for (s of r.scopes; track s) { <bdi dir="ltr" class="scope">{{ s }}</bdi> }</span>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .result { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
    .result.ok { border-color: color-mix(in srgb, var(--ecms-ok) 40%, transparent); }
    .result.bad { border-color: color-mix(in srgb, var(--ecms-bad) 40%, transparent); }
    .head { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; line-height: 1.6;
      tui-icon { font-size: 20px; flex: none; margin-block-start: 2px; } }
    .ok .head { color: var(--ecms-ok); }
    .bad .head { color: var(--ecms-bad); }
    .why { display: block; color: var(--ecms-text); font-weight: 400; }
    .typed { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; flex: none; } }
    .checks { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 6px var(--ecms-space-4); }
    .checks li { display: flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      tui-icon { font-size: 16px; flex: none; } }
    .checks li[data-state='pass'] tui-icon { color: var(--ecms-ok); }
    .checks li[data-state='fail'] { color: var(--ecms-bad); font-weight: 600; }
    .checks li[data-state='skip'] { color: var(--ecms-text-3); }
    .facts { font: var(--ecms-font-body); }
    .facts dd.warn { color: var(--ecms-warn); }
    .tone { display: inline-flex; align-items: center; gap: 6px; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-text-3); }
    .tone[data-tone='ok'] .dot { background: var(--ecms-ok); }
    .tone[data-tone='warn'] .dot { background: var(--ecms-warn); }
    .tone[data-tone='bad'] .dot { background: var(--ecms-bad); }
    .scopes .field-label { margin-block-end: 4px; }
    .scope-list { display: flex; flex-wrap: wrap; gap: 6px; }
    .scope { padding: 2px 8px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-2); font: var(--ecms-font-caption);
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaTestResultView {
  readonly view = input.required<WaTestView>();
  protected readonly TID = WA_TID;
  protected readonly checks = WA_TEST_CHECKS;
  private i18n = inject(I18nService);

  /** WA_ERRORS' text of the refusal (a code this build does not know: the generic «تعذّر الاتصال» headline only) */
  protected readonly why = computed(() => {
    const t = testFailureText(this.view().result);
    return t ? this.i18n.l(t) : '';
  });

  /** a passing test with a token of ANOTHER app: the neutral information line's names (an unknown name: «غير معروف») */
  protected readonly otherApp = computed(() => {
    const a = tokenAppInfo(this.view().result);
    if (!a) return null;
    const unknown = this.i18n.t('whatsapp.test.unknownApp');
    return { tokenApp: a.tokenApp ?? unknown, app: a.app ?? unknown };
  });
  private readonly failed = computed(() => firstFailedCheck(this.view().result));

  protected checkState(c: WaTestCheck): 'pass' | 'fail' | 'skip' {
    const r = this.view().result;
    if (r.checks[c]) return 'pass';
    const first = this.failed();
    if (first === c) return 'fail';
    return 'skip';
  }

  protected qualityTone(q: WaQuality): string {
    return QUALITY_TONE[q] ?? 'muted';
  }

  protected tier(t: string | null): number | 'unlimited' | null {
    return tierCount(t);
  }
}
