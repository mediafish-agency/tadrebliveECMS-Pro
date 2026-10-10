import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { fontStack, previewTokens, radiusPx, type ThemeDraft } from './theme-model';

/**
 * A small picture of a center site in a theme (the gallery cards, the live preview beside the colour pickers): the
 * header in the theme's header style, a hero with the primary button, and course cards with an accent badge — in the
 * draft's colours, corner style and font. Colours are data (the center's choice), never the staff app's tokens.
 */
@Component({
  selector: 'ecms-theme-preview',
  imports: [TranslocoPipe],
  template: `
    <div class="site" [attr.data-header]="t().headerStyle" [attr.data-shadow]="t().shadow" aria-hidden="true"
         [style.--p]="t().primary" [style.--op]="t().onPrimary" [style.--a]="t().accent" [style.--oa]="t().onAccent" [style.--s]="t().surface"
         [style.--s2]="t().surface2" [style.--ink]="t().ink" [style.--muted]="t().muted" [style.--r]="radius()" [style.--btn-r]="buttonRadius()" [style.--font]="font()">
      <div class="hdr">
        <span class="logo"></span>
        @if (!compact()) { <span class="links"><i></i><i></i><i></i></span> }
        <span class="hcta">{{ 'website.theme.sample.cta' | transloco }}</span>
      </div>
      <div class="hero">
        <b class="h1">{{ 'website.theme.sample.title' | transloco }}</b>
        @if (!compact()) { <span class="txt">{{ 'website.theme.sample.text' | transloco }}</span> }
        <span class="btns">
          <span class="btn primary">{{ 'website.theme.sample.cta' | transloco }}</span>
          <span class="btn ghost">{{ 'website.theme.sample.more' | transloco }}</span>
        </span>
      </div>
      <div class="cards">
        @for (i of cards(); track i) {
          <span class="card">
            <span class="badge">{{ 'website.theme.sample.badge' | transloco }}</span>
            <b>{{ 'website.theme.sample.course' | transloco }}</b>
            <i></i><i class="short"></i>
          </span>
        }
      </div>
    </div>
  `,
  styleUrl: './theme-preview.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemePreview {
  readonly draft = input.required<ThemeDraft>();
  /** the gallery card's smaller picture */
  readonly compact = input(false);

  protected readonly t = computed(() => previewTokens(this.draft()));
  protected readonly cards = computed(() => (this.compact() ? [0, 1] : [0, 1, 2]));
  /* single style bindings (no style map: its styling code would join the initial bundle for this one screen) */
  protected readonly radius = computed(() => `${Math.min(radiusPx(this.t().radius), 16)}px`);
  protected readonly buttonRadius = computed(() => {
    const t = this.t();
    const r = radiusPx(t.radius);
    return `${t.buttonShape === 'pill' ? 999 : t.buttonShape === 'square' ? Math.min(r, 2) : Math.max(r, 6)}px`;
  });
  protected readonly font = computed(() => fontStack(this.draft()));
}
