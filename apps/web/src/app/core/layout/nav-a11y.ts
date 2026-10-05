import { Directive, ElementRef, afterRenderEffect, effect, inject, input } from '@angular/core';
import { RouterLinkActive } from '@angular/router';

/**
 * `aria-current="page"` on the side-menu row of the current page (the best match, see matchMenuItem).
 * RouterLinkActive is a host directive of tuiAsideItem and owns the attribute: every update it removes it unless its
 * own `ariaCurrentWhenActive` is set, so a plain `[attr.aria-current]` binding is wiped. This sets that input on the
 * best match only (its RouterLinkActive is then active too: a best match is always a prefix match) and asks
 * RouterLinkActive to re-apply it.
 */
@Directive({ selector: '[ecmsNavCurrent]' })
export class NavCurrent {
  private rla = inject(RouterLinkActive, { self: true });
  readonly current = input.required<boolean>({ alias: 'ecmsNavCurrent' });

  constructor() {
    effect(() => {
      this.rla.ariaCurrentWhenActive = this.current() ? 'page' : undefined;
      this.rla.ngOnChanges({}); // RouterLinkActive.update(): re-applies (or removes) aria-current
    });
  }
}

/**
 * `aria-expanded` of an accordion head (`button tuiAsideItem` in a tui-aside-group) while the menu is expanded.
 * Taiga's dropdown a11y owns the attribute for the rail's hover sub-menu and removes it when there is no sub-menu
 * (the expanded menu), which would leave the accordion without its state. `null` (the rail) leaves it to Taiga;
 * this runs after rendering, so it lands after Taiga's effect.
 */
@Directive({ selector: '[ecmsNavExpanded]' })
export class NavExpanded {
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly state = input.required<boolean | null>({ alias: 'ecmsNavExpanded' });

  constructor() {
    afterRenderEffect({
      write: () => {
        const open = this.state();
        if (open !== null) this.el.nativeElement.setAttribute('aria-expanded', String(open));
      },
    });
  }
}
