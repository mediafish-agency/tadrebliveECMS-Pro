/**
 * A text someone typed (a name from a public form, a center name) as a transloco parameter. Transloco interpolates the
 * result again while it still holds «{{…}}» (@jsverse/transloco DefaultTranspiler), so a value containing «{{name}}»
 * passed as `name` never finishes and freezes the tab: the braces are kept apart by a zero-width space.
 */
export const plainParam = (v: string | null | undefined): string => (v ?? '').replace(/\{\{/g, '{​{').replace(/\}\}/g, '}​}');
