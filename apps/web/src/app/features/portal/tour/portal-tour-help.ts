import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { PortalTourService } from './portal-tour.service';

/**
 * The portal header's «؟» (TID.tour.help, as the staff top bar's) and its menu: «جولة في هذه الصفحة», «الجولة الترحيبية»
 * (the first-sign-in tour), «دليل هذه الصفحة» (the help article on the platform site) and «تشغيل الجولات تلقائيًا».
 * Opening the menu loads the tour chunk (what this page offers); the button itself is part of the portal shell.
 * Labels: the `portal` scope (`portal.tour.*`), loaded with the shell.
 */
@Component({
  selector: 'ecms-portal-tour-help',
  imports: [TranslocoDirective, TuiButton, TuiDataList, TuiDropdown, TuiIcon],
  template: `
    <ng-container *transloco="let t">
      <button tuiButton type="button" appearance="flat" size="s" class="tool" iconStart="@tui.circle-help"
              [tuiDropdown]="menu" [tuiDropdownOpen]="open()" (tuiDropdownOpenChange)="toggle($event)" tuiDropdownAlign="end"
              [attr.title]="t('portal.tour.help')" [attr.data-testid]="TID.tour.help">
        <span class="tool-text">{{ t('portal.tour.helpShort') }}</span>
      </button>
      <ng-template #menu>
        <tui-data-list size="m" [attr.aria-label]="t('portal.tour.help')" [attr.data-testid]="TID.tour.menu">
          <button tuiOption type="button" iconStart="@tui.map" [disabled]="!hasPage()" (click)="page()" [attr.data-testid]="TID.tour.page">
            {{ t('portal.tour.page') }}
          </button>
          <button tuiOption type="button" iconStart="@tui.hand" (click)="welcome()" [attr.data-testid]="TID.tour.welcome">
            {{ t('portal.tour.welcome') }}
          </button>
          @if (guide(); as href) {
            <a tuiOption iconStart="@tui.book-open" [href]="href" target="_blank" rel="noopener" (click)="open.set(false)" [attr.data-testid]="TID.tour.guide">
              {{ t('portal.tour.guide') }}
            </a>
          }
          <hr class="sep" />
          <button tuiOption type="button" role="menuitemcheckbox" [attr.aria-checked]="tours.auto()" (click)="toggleAuto()" [attr.data-testid]="TID.tour.auto">
            <span class="check" [class.on]="tours.auto()" aria-hidden="true">@if (tours.auto()) { <tui-icon icon="@tui.check" /> }</span>
            {{ t('portal.tour.auto') }}
          </button>
        </tui-data-list>
      </ng-template>
    </ng-container>
  `,
  styles: `
    :host { display: contents; }
    /* the header's other tools (portal-shell.ts): its ink, icon-only on a phone (the text stays the accessible name) */
    .tool { color: var(--portal-header-ink, var(--ecms-text)); }
    @media (max-width: 599.98px) {
      .tool { inline-size: 44px; block-size: 44px; padding: 0; justify-content: center; }
      .tool-text { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    }
    .sep { border: 0; block-size: 1px; background: var(--ecms-border); margin: 4px 0; }
    .check {
      display: inline-grid; place-items: center; inline-size: 18px; block-size: 18px; margin-inline-end: 8px; flex: none;
      border-radius: 4px; box-shadow: inset 0 0 0 1.5px var(--ecms-border-strong); color: var(--ecms-on-ink);
      tui-icon { font-size: 14px; }
    }
    .check.on { background: var(--ecms-ink); box-shadow: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalTourHelp {
  protected readonly TID = TID;
  protected readonly tours = inject(PortalTourService);

  readonly open = signal(false);
  protected readonly hasPage = signal(true);
  protected readonly guide = signal<string | null>(null);

  /** opening: what this page offers (the tour chunk; the state, for the switch) */
  async toggle(open: boolean): Promise<void> {
    this.open.set(open);
    if (!open) return;
    void this.tours.loadState();
    const o = await this.tours.offers();
    this.hasPage.set(o.page);
    this.guide.set(o.guide);
  }

  async page(): Promise<void> {
    this.open.set(false);
    await this.tours.startPage();
  }

  async welcome(): Promise<void> {
    this.open.set(false);
    await this.tours.startWelcome();
  }

  async toggleAuto(): Promise<void> {
    try {
      await this.tours.setAuto(!this.tours.auto());
    } catch {
      /* the switch shows the server's state on the next read */
    }
  }
}
