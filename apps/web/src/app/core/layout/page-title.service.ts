import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';

export interface Crumb {
  label: string;
  /** router link; the last crumb usually has none */
  link?: string | unknown[];
}

/**
 * OWNER: F1. Current page title + breadcrumbs. Pages call `set('الطلاب')` or `set('أحمد', [{label:'الطلاب', link:'/m/student'}])`.
 * Keeps `document.title` as "<page> · <center name>".
 */
@Injectable({ providedIn: 'root' })
export class PageTitle {
  private ctx = inject(AppContext);
  private i18n = inject(I18nService);
  private titleSvc = inject(Title);

  /** a literal title (page headers) … */
  private readonly text = signal<string>('');
  /** … or an i18n key (menu titles), translated reactively: translations may still be loading, or the language may change */
  private readonly key = signal<string | null>(null);
  readonly title = computed(() => {
    const key = this.key();
    return key ? this.i18n.t(key) : this.text();
  });
  readonly crumbs = signal<readonly Crumb[]>([]);
  readonly documentTitle = computed(() => {
    const site = this.i18n.l(this.ctx.displayName());
    return this.title() ? `${this.title()} · ${site}` : site;
  });

  constructor() {
    effect(() => this.titleSvc.setTitle(this.documentTitle()));
  }

  set(title: string, crumbs: readonly Crumb[] = []): void {
    this.key.set(null);
    this.text.set(title);
    this.crumbs.set(crumbs);
  }

  /** Title from an i18n key (e.g. the sidebar label `nav.students`). */
  setKey(key: string | null, crumbs: readonly Crumb[] = []): void {
    this.text.set('');
    this.key.set(key);
    this.crumbs.set(crumbs);
  }
}
