#!/usr/bin/env python3
"""Replace Angular Material system tokens (--mat-sys-*) with ECMS design tokens in apps/web/src (see docs/DESIGN.md §2)."""
import pathlib, re, sys
MAP = {
    'on-surface-variant': 'ecms-text-2', 'on-surface': 'ecms-text', 'surface-container-lowest': 'ecms-surface',
    'surface-container-low': 'ecms-canvas', 'surface-container-highest': 'ecms-surface-3', 'surface-container-high': 'ecms-surface-3',
    'surface-container': 'ecms-surface-2', 'surface': 'ecms-surface', 'outline-variant': 'ecms-border', 'outline': 'ecms-border-strong',
    'on-primary-container': 'ecms-signal-ink', 'primary-container': 'ecms-signal-soft', 'on-primary': 'ecms-on-signal', 'primary': 'ecms-signal',
    'on-secondary-container': 'ecms-text', 'secondary-container': 'ecms-ink-soft', 'on-tertiary-container': 'ecms-text', 'tertiary-container': 'ecms-ink-soft',
    'on-tertiary': 'ecms-on-ink', 'tertiary': 'ecms-ink', 'on-error-container': 'ecms-bad', 'error-container': 'ecms-bad-bg', 'on-error': 'ecms-on-signal',
    'error': 'ecms-bad', 'inverse-surface': 'ecms-ink',
    'headline-small': 'tui-typography-heading-h5', 'title-large': 'tui-typography-heading-h5', 'title-medium': 'tui-typography-heading-h6',
    'title-small': 'tui-typography-ui-l', 'label-large': 'tui-typography-ui-m', 'label-medium': 'tui-typography-ui-s', 'body-medium': 'tui-typography-body-m',
    'body-small': 'tui-typography-body-s',
}
keys = sorted(MAP, key=len, reverse=True)
pat = re.compile(r'--mat-sys-(' + '|'.join(map(re.escape, keys)) + r')\b')
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'apps/web/src')
changed = 0
for p in root.rglob('*'):
    if p.suffix not in {'.scss', '.css', '.ts', '.html'} or not p.is_file():
        continue
    s = p.read_text(encoding='utf-8')
    t = pat.sub(lambda m: '--' + MAP[m.group(1)], s)
    if t != s:
        p.write_text(t, encoding='utf-8'); changed += 1
left = sorted({m for p in root.rglob('*') if p.suffix in {'.scss', '.ts', '.html'} for m in re.findall(r'--mat-sys-[a-z-]+', p.read_text(encoding='utf-8'))})
print(f'files changed: {changed}; unmapped left: {left}')
