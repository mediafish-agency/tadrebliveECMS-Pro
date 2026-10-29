import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import type { CenterSeoCheck, CenterSeoCheckKey, CenterSeoReadiness } from '@ecms/shared';
import { NumPipe } from '../../core/i18n/pipes';
import { WEBSITE_BASE } from './website-layout';

/** Where each check is fixed (the builder's screens, or the center's settings for the logo and the governorate). */
export function seoFixLink(c: Pick<CenterSeoCheck, 'key' | 'pageId'>): string | null {
  const settings = `${WEBSITE_BASE}/settings`;
  const links: Record<CenterSeoCheckKey, string | null> = {
    published: null,
    description: settings,
    starterDescription: settings,
    shareImage: settings,
    logo: '/settings/center/identity',
    address: settings,
    map: settings,
    hours: settings,
    phone: settings,
    pageDescriptions: c.pageId ? `${WEBSITE_BASE}/pages/${c.pageId}` : `${WEBSITE_BASE}/pages`,
    imageAlt: `${WEBSITE_BASE}/pages`,
    english: `${WEBSITE_BASE}/groups`,
    domain: '/settings/center/domain',
  };
  return links[c.key];
}

/** The card's rows: the checks still to do first (in the API's order), then the done ones; advice last. */
export function seoRows(r: CenterSeoReadiness | null): CenterSeoCheck[] {
  if (!r) return [];
  const rank = (c: CenterSeoCheck) => (c.ok ? 2 : c.advice ? 1 : 0);
  return [...r.checks].sort((a, b) => rank(a) - rank(b));
}

/**
 * SEO-B «جاهزية محركات البحث» on «نظرة عامة»: what a search engine finds of the site — published, the description (and
 * not the starter's text), the share image, the logo, the address and governorate, the map, the detailed hours, a
 * phone, pages without a description, images without an alternative text, English completeness (with English on), a
 * custom domain (advice) — each with a link to where it is fixed, and the score. GET API.website.seo (seo.service.ts).
 */
@Component({
  selector: 'ecms-seo-readiness',
  imports: [RouterLink, TranslocoPipe, TuiIcon, TuiProgress, NumPipe],
  template: `
    <section class="card" data-testid="website-seo-card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.search-check" /></span>
        <div class="heads"><h2>{{ 'website.seo.title' | transloco }}</h2><div class="hint">{{ 'website.seo.hint' | transloco }}</div></div>
        @if (readiness(); as r) {
          <div class="actions score" data-testid="website-seo-score"><b>{{ r.score | num }}٪</b></div>
        }
      </header>
      @if (readiness(); as r) {
        <progress tuiProgressBar size="s" max="100" [value]="r.score" [attr.aria-label]="'website.seo.title' | transloco"></progress>
        <ul class="checks" role="list">
          @for (c of rows(); track c.key) {
            <li [class.ok]="c.ok" [class.advice]="!c.ok && c.advice" [attr.data-testid]="'website-seo-' + c.key" [attr.data-ok]="c.ok">
              <tui-icon [icon]="c.ok ? '@tui.circle-check' : c.advice ? '@tui.lightbulb' : '@tui.circle-alert'" aria-hidden="true" />
              <div class="text">
                <b>{{ ('website.seo.checks.' + c.key + '.title') | transloco }}</b>
                @if (!c.ok) {
                  <small>{{ ('website.seo.checks.' + c.key + '.fix') | transloco: { count: (c.count ?? 0 | num), names: (c.names ?? []).join('، ') } }}</small>
                }
              </div>
              @if (!c.ok && link(c); as to) {
                <a class="fix" [routerLink]="to" [attr.data-testid]="'website-seo-fix-' + c.key">{{ 'website.seo.fix' | transloco }}</a>
              }
            </li>
          }
        </ul>
        <p class="note">{{ 'website.seo.note' | transloco }}</p>
      } @else {
        <p class="note">{{ 'website.seo.loading' | transloco }}</p>
      }
    </section>
  `,
  styles: `
    .score b { font: var(--ecms-font-heading); font-variant-numeric: tabular-nums; }
    progress { margin-block-end: var(--ecms-space-3); }
    .checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2) var(--ecms-space-4); margin: 0; padding: 0; list-style: none; }
    .checks li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); padding: var(--ecms-space-2) 0; min-inline-size: 0; }
    .checks tui-icon { flex: none; margin-block-start: 2px; color: var(--ecms-bad); }
    .checks li.advice tui-icon { color: var(--ecms-warn); }
    .checks li.ok tui-icon { color: var(--ecms-ok); }
    .text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
    .text b { font-weight: 600; }
    li.ok .text b { font-weight: 500; color: var(--ecms-text-2); }
    .text small { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .fix { flex: none; align-self: center; color: var(--ecms-link); font: var(--ecms-font-caption); font-weight: 600; text-decoration: none; padding: 6px 4px; }
    .fix:hover { text-decoration: underline; }
    .fix:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
    .note { margin: var(--ecms-space-3) 0 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    @media (max-width: 719.98px) { .checks { grid-template-columns: minmax(0, 1fr); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeoReadinessCard {
  readonly readiness = input<CenterSeoReadiness | null>(null);
  protected readonly rows = computed(() => seoRows(this.readiness()));
  protected readonly link = seoFixLink;
}
