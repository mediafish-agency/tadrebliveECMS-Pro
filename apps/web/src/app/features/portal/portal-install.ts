import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';

/** Chrome / Edge / Samsung Internet's install offer (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'ecms.portal.installHint';

/**
 * OWNER: W6 (Phase 4). «إضافة إلى الشاشة الرئيسية»: the portal installs as the center's own app (the per-center manifest,
 * portal-head.ts). Where the browser offers it (Android Chrome: `beforeinstallprompt`), the home page shows one button
 * that opens the browser's own dialog; on an iPhone / iPad Safari (no such event) it shows how: «مشاركة» then «إضافة إلى
 * الشاشة الرئيسية». Never shown inside the installed app, nor again once dismissed on this device.
 */
@Injectable({ providedIn: 'root' })
export class PortalInstall {
  private doc = inject(DOCUMENT);
  private deferred = signal<InstallPromptEvent | null>(null);
  private dismissed = signal(readDismissed());
  private started = false;

  /** the browser can show its install dialog now */
  readonly canPrompt = computed(() => this.deferred() !== null);
  /** the hint to show on the home page: the button, the iOS steps, or none */
  readonly hint = computed<'prompt' | 'ios' | null>(() => {
    if (this.dismissed() || this.standalone()) return null;
    if (this.deferred()) return 'prompt';
    return this.isIos() ? 'ios' : null;
  });

  /** Listens for the browser's offer (the shell calls it once, as early as it can: the event fires once per load). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.doc.defaultView?.addEventListener('beforeinstallprompt', (e: Event) => {
      e.preventDefault(); // our own button, not the mini-infobar
      this.deferred.set(e as InstallPromptEvent);
    });
    this.doc.defaultView?.addEventListener('appinstalled', () => this.deferred.set(null));
  }

  /** «إضافة إلى الشاشة الرئيسية»: the browser's dialog (once per offer). */
  async install(): Promise<void> {
    const e = this.deferred();
    if (!e) return;
    this.deferred.set(null);
    try {
      await e.prompt();
      if ((await e.userChoice).outcome === 'accepted') this.dismiss();
    } catch {
      /* the browser withdrew its offer */
    }
  }

  /** «إخفاء»: never again on this device. */
  dismiss(): void {
    this.dismissed.set(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* private mode: hidden for this visit only */
    }
  }

  private standalone(): boolean {
    const w = this.doc.defaultView;
    return !!w && (w.matchMedia?.('(display-mode: standalone)').matches === true || (w.navigator as { standalone?: boolean }).standalone === true);
  }

  private isIos(): boolean {
    const n = this.doc.defaultView?.navigator;
    if (!n) return false;
    // iPadOS reports a Mac: a Mac with touch is an iPad
    return /iPhone|iPad|iPod/.test(n.userAgent) || (/Macintosh/.test(n.userAgent) && n.maxTouchPoints > 1);
  }
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}
