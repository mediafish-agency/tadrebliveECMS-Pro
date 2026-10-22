import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import { ANSWER_LETTERS, QUESTION_TYPE_LABELS, type LrnBankDto, type LrnDoc, type LrnQuestionWrite } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { LrnEditorMedia } from '../../shared/learning-editor/lrn-editor-media';
import { FileDrop } from '../../shared/ui/file-drop';
import { LearningQuizApi } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface WordImportData {
  bank: LrnBankDto;
}

/** One question of the file as the review screen shows it. */
interface Row {
  index: number;
  write: LrnQuestionWrite;
  images: { target: string; at: string }[];
  /** the file's own problems (the parser's) and the server's check */
  issues: string[];
  duplicateOf: number | null;
}

/** The questions per check / commit request (the API takes ≤ 200 and a 1 MB body). */
const BATCH = 40;

/** A write with every image node dropped (the check runs before any upload: nothing is stored unless committed). */
function withoutImages(w: LrnQuestionWrite): LrnQuestionWrite {
  const drop = (d: LrnDoc | null | undefined): LrnDoc | null => (d ? { ...d, content: d.content.filter((b) => b.type !== 'image') } : null);
  const stem = drop(w.stem)!;
  return {
    ...w, stem: stem.content.length ? stem : { ...stem, content: [{ type: 'paragraph' }] },
    choices: w.choices.map((c) => ({ ...c, doc: drop(c.doc)!.content.length ? drop(c.doc)! : { ...c.doc, content: [{ type: 'paragraph' }] } })),
    explanation: drop(w.explanation),
  };
}

/** Set a `mediaId` at a JSON path of a write (the parser's `images[].at`: `stem.content.1`, `choices.0.doc.content.0`). */
function setMediaId(w: LrnQuestionWrite, at: string, mediaId: number): void {
  let node: unknown = w;
  for (const k of at.split('.')) node = (node as Record<string, unknown>)?.[/^\d+$/.test(k) ? Number(k) : k];
  const attrs = (node as { attrs?: { mediaId?: number } } | undefined)?.attrs;
  if (attrs) attrs.mediaId = mediaId;
}

/**
 * OWNER: L-Q2 (Phase 9b quiz2). «استيراد من Word» (docs/PHASE9-LMS-PLAN.md §8.8): the .docx is read IN THE BROWSER
 * (shared/learning-editor/word-import, lazy: fflate + the OMML → LaTeX walker) — the file never reaches the server. Then
 * the review screen: every question rendered with its choices and key, the file's problems (no key, MathType objects:
 * «حوّل معادلات MathType إلى معادلات Office ثم أعد الاستيراد», formulas Word wrote in a way we cannot read) and the
 * server's check (POST questionsBulk commit:false, in batches: KaTeX, the type rules, look-alikes in the bank). Nothing
 * is stored before «حفظ»: only then are the images uploaded (the image pipeline, as the editor does) and the valid,
 * non-duplicate questions created. Closes with the number created.
 */
@Component({
  selector: 'ecms-learning-word-import',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, FileDrop, LrnContent],
  providers: [LrnEditorMedia],
  styles: [LRN_FORM_STYLES, `
    .rows { list-style: none; margin: 0; padding: 0; max-block-size: 55vh; overflow-y: auto; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); }
    .row.bad { border-color: var(--ecms-bad); background: var(--ecms-bad-bg); }
    .head { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; font: var(--ecms-font-label); }
    .ch { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    .ch li { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding-inline: var(--ecms-space-2); border-radius: var(--ecms-radius-s); }
    .ch li.key { background: var(--ecms-ok-bg); }
    .issues { margin: 0; padding-inline-start: 1.2em; color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .sum { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); font: var(--ecms-font-label); }
    .sum span { display: inline-flex; align-items: center; gap: var(--ecms-space-1); }
    .sum tui-icon { font-size: 18px; }
    .sum .ok { color: var(--ecms-ok); } .sum .bad { color: var(--ecms-bad); }
  `],
  template: `
    <div class="dialog-form" [attr.data-testid]="Q2.bank.wordDialog">
      <p class="hint">{{ 'learning.word.hint' | transloco }}</p>
      @if (!rows()) {
        <ecms-file-drop accept=".docx" [maxSizeMb]="20" [testId]="Q2.bank.wordFile" (file)="read($event)" />
        @if (busy()) { <p class="hint" role="status">{{ 'learning.word.reading' | transloco }}</p> }
      } @else {
        <div class="sum" role="status" [attr.data-testid]="Q2.bank.wordSummary">
          <span><tui-icon class="ok" icon="@tui.circle-check" />{{ 'learning.word.valid' | transloco: { n: valid().length } }}</span>
          <span><tui-icon class="bad" icon="@tui.circle-alert" />{{ 'learning.word.invalid' | transloco: { n: rows()!.length - valid().length } }}</span>
          @if (mathType()) { <span class="bad">{{ 'learning.word.mathType' | transloco: { n: mathType() } }}</span> }
        </div>
        @if (mathType()) { <p class="notice warn" role="note">{{ 'learning.word.issues.mathtype' | transloco }}</p> }
        <ul class="rows">
          @for (r of rows(); track r.index) {
            <li class="row" [class.bad]="r.issues.length" [attr.data-testid]="Q2.bank.wordRow" [attr.data-ok]="!r.issues.length">
              <span class="head">
                <strong>{{ 'learning.word.question' | transloco: { n: r.index } }}</strong>
                <span tuiBadge size="s" appearance="neutral">{{ i18n.l(typeLabels[r.write.type]) }}</span>
                @if (r.duplicateOf) { <span tuiBadge size="s" appearance="warning">{{ 'learning.word.duplicate' | transloco }}</span> }
              </span>
              <ecms-lrn-content [doc]="r.write.stem" [compact]="true" />
              @if (r.write.type === 'true_false') {
                <span class="hint">{{ 'learning.word.tfKey' | transloco: { v: (tfValue(r.write) ? 'learning.question.true' : 'learning.question.false') | transloco } }}</span>
              } @else {
                <ul class="ch">
                  @for (c of r.write.choices; track c.id; let i = $index) {
                    <li [class.key]="isKey(r.write, c.id)"><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [compact]="true" />
                      @if (isKey(r.write, c.id)) { <span class="sr-only">{{ 'learning.attempts.key' | transloco }}</span> }</li>
                  }
                </ul>
              }
              @if (r.issues.length) {
                <ul class="issues">@for (i of r.issues; track i) { <li>{{ issue(i) }}</li> }</ul>
              }
            </li>
          }
        </ul>
        @if (progress(); as p) { <p class="hint" role="status">{{ 'learning.word.uploading' | transloco: { n: p.done, total: p.total } }}</p> }
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        @if (rows()) {
          <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid().length" (click)="commit()" [attr.data-testid]="Q2.bank.wordCommit">
            {{ 'learning.word.commit' | transloco: { n: valid().length } }}
          </button>
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WordImportDialog {
  protected readonly ctx = dialogContext<WordImportData, number>();
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  private readonly api = inject(LearningQuizApi);
  private readonly toast = inject(Toast);
  private readonly media = inject(LrnEditorMedia);
  protected readonly rows = signal<Row[] | null>(null);
  protected readonly mathType = signal(0);
  protected readonly busy = signal(false);
  protected readonly progress = signal<{ done: number; total: number } | null>(null);
  protected readonly valid = computed(() => (this.rows() ?? []).filter((r) => !r.issues.length && r.duplicateOf === null));
  private medias = new Map<string, { bytes: Uint8Array; mime: string | null }>();

  protected letter(i: number): string {
    return ANSWER_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  protected tfValue(w: LrnQuestionWrite): boolean {
    return 'value' in w.answer && w.answer.value;
  }

  protected isKey(w: LrnQuestionWrite, id: string): boolean {
    return 'correct' in w.answer && w.answer.correct.includes(id);
  }

  /** A problem in words: the parser's codes and the server's (`latex_invalid:stem` → its field). */
  protected issue(code: string): string {
    const [base, field] = code.split(':');
    const key = `learning.word.issues.${base}`;
    const text = this.i18n.t(key);
    const where = field ? this.i18n.t(field.startsWith('choices') ? 'learning.word.inChoice' : field === 'explanation' ? 'learning.word.inExplanation' : 'learning.word.inStem') : '';
    return (text === key ? code : text) + (where ? ` (${where})` : '');
  }

  /** The file → the questions (in the browser) → the server's check, in batches. */
  protected async read(file: File): Promise<void> {
    this.busy.set(true);
    try {
      const w = await import('../../shared/learning-editor/word-import');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let content: ReturnType<typeof w.readDocx>;
      try {
        content = w.readDocx(bytes);
      } catch (e) {
        const code = e instanceof w.WordImportError ? e.code : 'unreadable';
        this.toast.error({ message: this.i18n.t(`learning.word.errors.${code}`) });
        return;
      }
      const result = w.wordToQuestions(content, { bankId: this.ctx.data.bank.id });
      if (!result.questions.length) {
        this.toast.error({ message: this.i18n.t('learning.word.errors.empty') });
        return;
      }
      this.medias = content.media;
      this.mathType.set(result.mathType);
      const rows: Row[] = result.questions.map((q) => ({ index: q.index, write: q.write, images: q.images, issues: [...q.issues], duplicateOf: null }));
      for (let i = 0; i < rows.length; i += BATCH) {
        const part = rows.slice(i, i + BATCH);
        const r = await this.api.bulk({ bankId: this.ctx.data.bank.id, questions: part.map((x) => withoutImages(x.write)), commit: false });
        for (const x of r.rows) {
          const row = part[x.index]!;
          row.issues.push(...x.issues.filter((c) => !row.issues.includes(c)));
          row.duplicateOf = x.duplicateOf;
        }
      }
      this.rows.set(rows);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  /** The images first (each file once, through the image pipeline), then the valid questions, in batches. */
  protected async commit(): Promise<void> {
    const list = this.valid();
    if (!list.length) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const targets = [...new Set(list.flatMap((r) => r.images.map((i) => i.target)))];
      const ids = new Map<string, number>();
      if (targets.length) {
        const { prepareLrnImage } = await import('../../shared/learning-editor/lrn-image-prepare');
        this.progress.set({ done: 0, total: targets.length });
        for (const t of targets) {
          const m = this.medias.get(t);
          if (m) {
            const prepared = await prepareLrnImage(new Blob([m.bytes.slice()], { type: m.mime ?? 'image/png' }), t.split('/').pop() ?? 'image');
            ids.set(t, (await this.media.upload(prepared)).id);
          }
          this.progress.update((p) => (p ? { ...p, done: p.done + 1 } : p));
        }
      }
      const writes = list.map((r) => {
        const w = structuredClone(r.write);
        for (const img of r.images) {
          const id = ids.get(img.target);
          if (id) setMediaId(w, img.at, id);
        }
        // an image that could not be prepared leaves the question without its images rather than unsaved
        return r.images.every((i) => ids.has(i.target)) ? w : withoutImages(w);
      });
      let created = 0;
      for (let i = 0; i < writes.length; i += BATCH) {
        created += (await this.api.bulk({ bankId: this.ctx.data.bank.id, questions: writes.slice(i, i + BATCH), commit: true })).created;
      }
      this.toast.success(this.i18n.t('learning.word.done', { n: created }));
      this.ctx.close(created);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.progress.set(null);
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
