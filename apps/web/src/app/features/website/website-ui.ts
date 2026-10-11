import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TID, type CenterSiteStatus } from '@ecms/shared';
import { WebsiteStore } from './website.store';

/** The site as visitors see it now (CenterSiteStatus + site_settings.enabled). */
export type SiteState = 'off' | 'unpublished' | 'live' | 'stopped';

/**
 * - off: «تفعيل الموقع» is off — `/` is the staff app exactly as today;
 * - unpublished: switched on but nothing published yet — `/` still opens the staff app (fail-open) until «نشر»;
 * - live: on and published — `/` is the website, staff use /admin;
 * - stopped: published earlier but switched off — `/` is the staff app again (after «نشر الموقع»).
 */
export function siteState(s: Pick<CenterSiteStatus, 'enabled' | 'published'> | null): SiteState {
  if (!s) return 'off';
  if (s.enabled) return s.published ? 'live' : 'unpublished';
  return s.published ? 'stopped' : 'off';
}

const STATE_APPEARANCE: Record<SiteState, string> = { off: 'neutral', unpublished: 'warning', live: 'positive', stopped: 'warning' };

/** «غير مفعّل» / «مفعّل، لم يُنشر بعد» / «منشور» / «متوقف، بانتظار النشر». */
@Component({
  selector: 'ecms-site-state-chip',
  imports: [TranslocoPipe, TuiBadge, TuiStatus],
  template: `<span tuiBadge tuiStatus size="m" [appearance]="appearance()" [attr.data-testid]="TID.website.status" [attr.data-site-state]="state()">
    {{ ('website.state.' + state()) | transloco }}</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteStateChip {
  protected readonly TID = TID;
  readonly state = input.required<SiteState>();
  protected readonly appearance = computed(() => STATE_APPEARANCE[this.state()]);
}

/** A settings save was refused as stale (409): «عدّل شخص آخر إعدادات الموقع. أعد التحميل.» */
@Component({
  selector: 'ecms-website-stale',
  imports: [TranslocoPipe, TuiButton, TuiIcon],
  template: `
    @if (store.stale()) {
      <div class="notice warn" role="alert" data-testid="website-stale">
        <tui-icon icon="@tui.triangle-alert" /><span class="grow">{{ 'website.stale' | transloco }}</span>
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" (click)="store.reload()">{{ 'cms.save.reload' | transloco }}</button>
      </div>
    }
  `,
  styles: `.notice { align-items: center; } .grow { flex: 1; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StaleNotice {
  protected readonly store = inject(WebsiteStore);
}
