/**
 * The package barrel (src/index.ts) re-exports every module with `export *`. Two modules exporting the same name make
 * that name ambiguous: TypeScript fails the build (TS2308) and an ES runtime silently drops it. This test names the
 * clash and the modules (values and types alike), so a new contract never shadows an old one (docs/SAAS-DESIGN.md §2.6).
 */
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../src');

describe('@ecms/shared barrel', () => {
  it('re-exports no name twice', () => {
    const index = resolve(SRC, 'index.ts');
    const program = ts.createProgram([index], { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2023, noEmit: true, types: [] });
    const checker = program.getTypeChecker();
    /** name → the declarations it resolves to (a re-export of the same declaration, e.g. ScheduleSlot, is not a clash) */
    const owners = new Map<string, Map<ts.Symbol, string>>();
    const sf = program.getSourceFile(index)!;
    for (const st of sf.statements) {
      if (!ts.isExportDeclaration(st) || st.exportClause || !st.moduleSpecifier) continue; // `export * from '…'` only
      const sym = checker.getSymbolAtLocation(st.moduleSpecifier)!;
      const from = (st.moduleSpecifier as ts.StringLiteral).text;
      for (const e of checker.getExportsOfModule(sym)) {
        const target = e.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(e) : e;
        const decls = owners.get(e.name) ?? new Map<ts.Symbol, string>();
        if (!decls.has(target)) decls.set(target, from);
        owners.set(e.name, decls);
      }
    }
    expect(owners.size).toBeGreaterThan(300);
    const dupes = [...owners].filter(([, decls]) => decls.size > 1).map(([n, decls]) => `${n}: ${[...decls.values()].join(', ')}`);
    expect(dupes).toEqual([]);
    // and the program itself has no ambiguity error
    const errs = ts.getPreEmitDiagnostics(program, sf).filter((d) => d.code === 2308).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(errs).toEqual([]);
  });
});
