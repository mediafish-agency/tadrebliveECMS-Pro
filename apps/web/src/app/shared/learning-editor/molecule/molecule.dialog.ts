import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { LEARNING_PATHS, LRN_DOC_LIMITS, LRN_TID, type LrnImageWidth, type LrnMoleculeDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { moleculeSource } from '../../learning-content/lrn-render';
import { moleculeErrorText, type LrnMoleculeDialogData, type LrnMoleculeDialogResult } from './molecule-types';

const WIDTHS: LrnImageWidth[] = ['auto', 25, 50, 75, 100];
const SMILES_RE = /^[A-Za-z0-9@+\-[\]()\\/%=#$:.*~]+$/;

/** The part of OpenChemLib the dialog uses (its own lazy chunk, ~343 KB gz: imported when the dialog opens). */
interface OclMolecule { toIsomericSmiles(): string; getAllAtoms(): number }
interface OclEditor {
  setMolecule(m: OclMolecule): void;
  getMolecule(): OclMolecule;
  setOnChangeListener(cb: (e: { type: string; isUserEvent: boolean }) => void): void;
  destroy(): void;
}
interface OclApi {
  Molecule: { fromSmiles(s: string): OclMolecule };
  CanvasEditor: new (el: HTMLElement, opts?: { readOnly?: boolean; initialMode?: 'molecule' }) => OclEditor;
}

/**
 * «صيغة بنائية» (Phase 9b, L-D; docs/PHASE9-LMS-PLAN.md §7.7) — a chemical structure: drawn in OpenChemLib's
 * CanvasEditor (imported when this dialog opens, a staff-only chunk) OR typed as SMILES (the keyboard's way, and what the
 * editor writes back as it changes). «عرض الصيغة» asks the SERVER to read it (POST LEARNING_PATHS.molecules:
 * OpenChemLib in Node → the canonical SMILES and its SVG, stored), the preview is that SVG as `<img>`; the node stores
 * `{smiles, mediaId, alt, width}`. The alt text is required (the compound's name, or a description).
 */
@Component({
  selector: 'ecms-lrn-molecule-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiLoader, TuiSegmented, TuiTextfield],
  styles: `
    .mol { display: grid; gap: var(--ecms-space-3); }
    .editor { position: relative; block-size: min(52vh, 380px); border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); overflow: hidden; background: #fff; }
    .editor-host { position: absolute; inset: 0; }
    .editor-state { position: absolute; inset: 0; display: grid; place-content: center; gap: var(--ecms-space-2); padding: var(--ecms-space-4); text-align: center; color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-2); }
    .row > .grow { flex: 1 1 16rem; min-inline-size: 0; }
    .preview { display: grid; justify-items: center; gap: var(--ecms-space-1); padding: var(--ecms-space-2); border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .preview img { max-inline-size: 100%; max-block-size: 220px; background: #fff; }
    .preview .smiles { font: var(--ecms-font-caption); color: var(--ecms-text-2); direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
    .widths { max-inline-size: 100%; overflow-x: auto; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; }
    .actions .danger { margin-inline-end: auto; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
  template: `
    <div class="mol" [attr.data-testid]="TID.editor.root + '-molecule'">
      <div class="editor" role="group" [attr.aria-label]="'learning.editor.molecule.canvasLabel' | transloco">
        <div #host class="editor-host" dir="ltr"></div>
        @if (editorState() !== 'ready') {
          <div class="editor-state" role="status">
            @if (editorState() === 'loading') { <tui-loader size="m" /> <span>{{ 'learning.editor.molecule.editorLoading' | transloco }}</span> }
            @else { <span>{{ 'learning.editor.molecule.editorFailed' | transloco }}</span> }
          </div>
        }
      </div>

      <div class="row">
        <div class="grow field">
          <tui-textfield [invalid]="!!problem()">
            <label tuiLabel for="lrn-mol-smiles">{{ 'learning.editor.molecule.smiles' | transloco }}</label>
            <input tuiInput id="lrn-mol-smiles" dir="ltr" autocomplete="off" spellcheck="false" [maxLength]="smilesMax" [ngModel]="smiles()" (ngModelChange)="typed($event)"
                   (keydown.enter)="$event.preventDefault(); render()" [attr.data-testid]="TID.editor.root + '-molecule-smiles'" />
          </tui-textfield>
          @if (problem()) { <tui-error [error]="problem()" /> } @else { <small class="field-hint">{{ 'learning.editor.molecule.smilesHint' | transloco }}</small> }
        </div>
        <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="rendering()" [disabled]="!smiles().trim()" (click)="render()"
                [attr.data-testid]="TID.editor.root + '-molecule-render'">{{ 'learning.editor.molecule.render' | transloco }}</button>
      </div>

      @if (previewSrc(); as src) {
        <figure class="preview" [attr.data-testid]="TID.editor.root + '-molecule-preview'">
          <img [src]="src" [alt]="alt() || result()?.smiles || ''" />
          <figcaption class="smiles">{{ result()?.smiles }}</figcaption>
        </figure>
      }

      <div class="field">
        <tui-textfield [invalid]="altShown() && !alt().trim()">
          <label tuiLabel for="lrn-mol-alt">{{ 'learning.editor.molecule.alt' | transloco }}</label>
          <input tuiInput id="lrn-mol-alt" dir="auto" required [maxLength]="altMax" [ngModel]="alt()" (ngModelChange)="alt.set($event)" (blur)="altTouched.set(true)"
                 [attr.data-testid]="TID.editor.root + '-molecule-alt'" />
        </tui-textfield>
        @if (altShown() && !alt().trim()) { <tui-error [error]="'learning.editor.molecule.altMissing' | transloco" /> }
        @else { <small class="field-hint">{{ 'learning.editor.molecule.altHint' | transloco }}</small> }
      </div>
      <div class="field">
        <span class="field-label" id="lrn-mol-width">{{ 'learning.editor.image.width' | transloco }}</span>
        <div class="widths">
          <tui-segmented size="s" aria-labelledby="lrn-mol-width" [activeItemIndex]="widthIndex()" (activeItemIndexChange)="width.set(widths[$event]!)">
            @for (w of widths; track w) { <button type="button">{{ w === 'auto' ? ('learning.editor.image.widthAuto' | transloco) : w + '%' }}</button> }
          </tui-segmented>
        </div>
      </div>

      <div class="actions">
        @if (data.attrs) {
          <button tuiButton type="button" size="m" appearance="secondary-destructive" class="danger" iconStart="@tui.trash-2" (click)="ctx.close({ delete: true })">{{ 'learning.editor.molecule.delete' | transloco }}</button>
        }
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" size="m" appearance="accent" [loading]="rendering()" [disabled]="!canSave()" (click)="save()" [attr.data-testid]="TID.editor.root + '-molecule-save'">
          {{ (data.attrs ? 'common.save' : 'learning.editor.molecule.insert') | transloco }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnMoleculeDialog {
  protected readonly ctx = dialogContext<LrnMoleculeDialogData, LrnMoleculeDialogResult>();
  protected readonly data = this.ctx.data;
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  protected readonly TID = LRN_TID;
  protected readonly widths = WIDTHS;
  protected readonly altMax = LRN_DOC_LIMITS.altMax;
  protected readonly smilesMax = LRN_DOC_LIMITS.smilesMax;
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

  protected readonly editorState = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly smiles = signal(this.data.attrs?.smiles ?? '');
  /** the server's answer for the current SMILES (what the node stores) */
  protected readonly result = signal<LrnMoleculeDto | null>(this.data.attrs?.mediaId ? { smiles: this.data.attrs.smiles, mediaId: this.data.attrs.mediaId, svgPath: '' } : null);
  protected readonly rendering = signal(false);
  protected readonly problem = signal('');
  protected readonly alt = signal(this.data.attrs?.alt ?? '');
  protected readonly altTouched = signal(false);
  protected readonly width = signal<LrnImageWidth>(this.data.attrs?.width ?? 'auto');
  protected readonly widthIndex = computed(() => Math.max(0, WIDTHS.indexOf(this.width())));
  protected readonly altShown = computed(() => this.altTouched() || !!this.data.attrs);
  protected readonly canSave = computed(() => !!this.alt().trim() && !!this.smiles().trim() && !this.rendering());

  /** the preview: the answer's SVG (a fresh render), else the node's own (docMedia / fetched) */
  private readonly nodeVariants = computed(() => (this.data.attrs?.mediaId ? this.data.media.variants(this.data.attrs.mediaId)() : null));
  protected readonly previewSrc = computed(() => {
    const r = this.result();
    if (!r) return null;
    if (r.svgPath) return r.svgPath;
    const v = this.nodeVariants();
    return v ? moleculeSource(r.mediaId, { [r.mediaId]: v }) : null;
  });

  private ocl: OclApi | null = null;
  private editor: OclEditor | null = null;
  /** a SMILES the editor wrote itself (its change listener) is not sent back to it */
  private fromEditor = false;

  constructor() {
    afterNextRender(() => void this.startEditor());
    inject(DestroyRef).onDestroy(() => {
      try {
        this.editor?.destroy();
      } catch {
        /* already gone */
      }
    });
  }

  private async startEditor(): Promise<void> {
    try {
      const mod = (await import('openchemlib')) as unknown as { default?: OclApi } & OclApi;
      this.ocl = mod.CanvasEditor ? mod : mod.default!;
      this.editor = new this.ocl.CanvasEditor(this.host().nativeElement, { initialMode: 'molecule' });
      const s = this.smiles().trim();
      if (s) this.loadIntoEditor(s);
      this.editor.setOnChangeListener((e) => {
        if (e.type !== 'molecule' || !e.isUserEvent || !this.editor) return;
        const m = this.editor.getMolecule();
        this.fromEditor = true;
        this.typed(m.getAllAtoms() ? m.toIsomericSmiles() : '');
        this.fromEditor = false;
      });
      this.editorState.set('ready');
    } catch {
      this.editorState.set('failed');
    }
  }

  private loadIntoEditor(smiles: string): boolean {
    if (!this.ocl || !this.editor || !SMILES_RE.test(smiles)) return false;
    try {
      this.editor.setMolecule(this.ocl.Molecule.fromSmiles(smiles));
      return true;
    } catch {
      return false;
    }
  }

  /** The SMILES changed (typed, or drawn): the server's answer no longer holds. */
  protected typed(v: string): void {
    this.smiles.set(v);
    this.problem.set('');
    if (this.result()?.smiles !== v.trim()) this.result.set(null);
  }

  /** «عرض الصيغة»: the editor shows it (typed), the server reads and stores it. */
  protected async render(): Promise<LrnMoleculeDto | null> {
    const s = this.smiles().trim();
    if (!s) return null;
    if (!this.fromEditor && this.editor) this.loadIntoEditor(s);
    if (s.length > LRN_DOC_LIMITS.smilesMax || !SMILES_RE.test(s)) {
      this.problem.set(this.i18n.t('learning.editor.molecule.invalid'));
      return null;
    }
    this.rendering.set(true);
    this.ctx.busy(true);
    try {
      const r = await firstValueFrom(this.http.post<LrnMoleculeDto>(LEARNING_PATHS.molecules, { smiles: s }));
      this.result.set(r);
      this.smiles.set(r.smiles);
      this.data.media.rememberSvg(r.mediaId, r.svgPath);
      return r;
    } catch (err) {
      // a fixed code → its sentence under the field (the structure's reason, the busy queue, the center's day)
      const text = moleculeErrorText(err);
      if (text) this.problem.set(this.i18n.l(text));
      else this.toast.error(err);
      return null;
    } finally {
      this.rendering.set(false);
      this.ctx.busy(false);
    }
  }

  protected async save(): Promise<void> {
    this.altTouched.set(true);
    const alt = this.alt().trim().slice(0, LRN_DOC_LIMITS.altMax);
    if (!alt) return;
    const r = this.result() ?? (await this.render());
    if (!r) return;
    this.ctx.close({ attrs: { smiles: r.smiles, mediaId: r.mediaId, alt, width: this.width() } });
  }
}
