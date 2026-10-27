import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import { API, TID, type OnboardingState } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { Toast } from '../feedback/toast.service';
import { TourService } from './tour.service';

/**
 * OWNER: tour-a. The top bar's «؟» (TID.tour.help) and its menu: «جولة في هذه الصفحة», «الجولة الترحيبية», «ابدأ مركزك»
 * (the owner, while the checklist is shown), «دليل هذه الصفحة» (the help article on the platform site) and the switch
 * «تشغيل الجولات تلقائيًا». Opening the menu loads the tour chunk (what this page offers); the button itself is eager.
 */
@Component({
  selector: 'ecms-tour-help-menu',
  imports: [TranslocoPipe, TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiIcon],
  template: `
    <button tuiIconButton type="button" appearance="flat" size="s" class="help" iconStart="@tui.circle-help"
            [tuiDropdown]="menu" [tuiDropdownOpen]="open()" (tuiDropdownOpenChange)="toggle($event)" tuiDropdownAlign="end"
            [tuiHint]="open() ? null : ('shell.tour.help' | transloco)" [attr.data-testid]="TID.tour.help">
      {{ 'shell.tour.help' | transloco }}
    </button>
    <ng-template #menu>
      <tui-data-list size="m" [attr.aria-label]="'shell.tour.help' | transloco" [attr.data-testid]="TID.tour.menu">
        <button tuiOption type="button" iconStart="@tui.map" [disabled]="!hasPage()" (click)="page()" [attr.data-testid]="TID.tour.page">
          {{ 'shell.tour.page' | transloco }}
        </button>
        <button tuiOption type="button" iconStart="@tui.hand" (click)="welcome()" [attr.data-testid]="TID.tour.welcome">
          {{ 'shell.tour.welcome' | transloco }}
        </button>
        @if (setup()) {
          <button tuiOption type="button" iconStart="@tui.list-checks" (click)="openSetup()" [attr.data-testid]="TID.tour.setup">
            {{ 'shell.tour.setup' | transloco }}
          </button>
        }
        @if (guide(); as href) {
          <a tuiOption iconStart="@tui.book-open" [href]="href" target="_blank" rel="noopener" (click)="open.set(false)" [attr.data-testid]="TID.tour.guide">
            {{ 'shell.tour.guide' | transloco }}
          </a>
        }
        <hr class="sep" />
        <button tuiOption type="button" role="menuitemcheckbox" [attr.aria-checked]="tours.auto()" (click)="toggleAuto()" [attr.data-testid]="TID.tour.auto">
          <span class="check" [class.on]="tours.auto()" aria-hidden="true">@if (tours.auto()) { <tui-icon icon="@tui.check" /> }</span>
          {{ 'shell.tour.auto' | transloco }}
        </button>
      </tui-data-list>
    </ng-template>
  `,
  styles: `
    :host { display: contents; }
    .help { color: var(--ecms-text-2); }
    .sep { border: 0; block-size: 1px; background: var(--ecms-border); margin: 4px 0; }
    .check {
      display: inline-grid; place-items: center; inline-size: 18px; block-size: 18px; margin-inline-end: 8px; flex: none;
      border-radius: 4px; box-shadow: inset 0 0 0 1.5px var(--ecms-border-strong); color: var(--ecms-on-ink);
      tui-icon { font-size: 14px; }
    }
    .check.on { background: var(--ecms-ink); box-shadow: none; }
    @media (max-width: 599.98px) {
      .help[tuiIconButton] { --t-size: var(--tui-height-m); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TourHelpMenu {
  protected readonly TID = TID;
  protected readonly tours = inject(TourService);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly doc = inject(DOCUMENT);

  readonly open = signal(false);
  protected readonly hasPage = signal(true);
  protected readonly guide = signal<string | null>(null);
  private readonly onboarding = signal<OnboardingState | null>(null);
  protected readonly setup = computed(() => !!this.auth.user()?.isOwner && !!this.onboarding()?.visible);

  /** opening: what this page offers (the tour chunk) and, for the owner, whether the checklist is shown */
  async toggle(open: boolean): Promise<void> {
    this.open.set(open);
    if (!open) return;
    const url = this.router.url;
    const engine = await this.tours.load();
    this.hasPage.set(engine.hasPageTour(url));
    this.guide.set(engine.pageGuide(url));
    if (this.auth.user()?.isOwner) {
      firstValueFrom(this.http.get<OnboardingState>(API.onboarding.state)).then((s) => this.onboarding.set(s), () => this.onboarding.set(null));
    }
  }

  async page(): Promise<void> {
    this.open.set(false);
    await this.tours.startPage();
  }

  async welcome(): Promise<void> {
    this.open.set(false);
    await this.tours.startWelcome();
  }

  /** «ابدأ مركزك»: the checklist on the home page */
  async openSetup(): Promise<void> {
    this.open.set(false);
    await this.router.navigateByUrl('/');
    // the card is a lazy chunk of the home page: wait for it (up to ~3 s)
    for (let i = 0; i < 30; i++) {
      const card = this.doc.querySelector(`[data-testid="${TID.onboarding.card}"]`);
      if (card) return card.scrollIntoView({ block: 'start', behavior: 'smooth' });
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async toggleAuto(): Promise<void> {
    try {
      await this.tours.setAuto(!this.tours.auto());
    } catch (e) {
      this.toast.error(e);
    }
  }
}
