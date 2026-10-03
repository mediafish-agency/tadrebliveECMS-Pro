import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { AppContext } from '../context/app-context';
import { I18nService } from '../i18n/i18n.service';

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

  readonly title = signal<string>('');
  readonly crumbs = signal<readonly Crumb[]>([]);
  readonly documentTitle = computed(() => {
    const site = this.i18n.l(this.ctx.displayName());
    return this.title() ? `${this.title()} · ${site}` : site;
  });

  constructor() {
    effect(() => this.titleSvc.setTitle(this.documentTitle()));
  }

  set(title: string, crumbs: readonly Crumb[] = []): void {
    this.title.set(title);
    this.crumbs.set(crumbs);
  }
}
