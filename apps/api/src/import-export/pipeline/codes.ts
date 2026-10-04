import { sql } from 'drizzle-orm';
import { nextSequence } from '../../db/sequences.js';
import type { TenantConn, TenantDb } from '../../db/types.js';

/**
 * Models whose `code` comes from the gapless `sequences` counter when the row brings none (same list as the
 * engine's write-ops). Their beforeCreate hooks touch the database only to draw that code, so once the import
 * has filled the codes in, the hook can run for a whole chunk before ONE multi-row INSERT.
 */
export const CODE_SEQUENCES: Readonly<Record<string, string>> = { student: 'student', group: 'group', teacher: 'teacher' };

/** Where an import draws the codes of the rows it creates: one `nextSequence(…, n)` per chunk, never one per row. */
export interface CodeSource {
  take(tx: TenantConn, seq: string, n: number): Promise<string[]>;
}

/**
 * Inside the write transaction. Used by skip mode, whose transactions are one chunk long, so the counter row is
 * locked for one chunk at most; a rolled-back savepoint returns its numbers.
 */
export const codesInTransaction: CodeSource = { take: (tx, seq, n) => nextSequence(tx, seq, n) };

const pgCode = (e: unknown): string | undefined => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code ?? err?.cause?.code;
};

/**
 * Abort mode writes the whole file in ONE transaction. Drawing codes inside it would keep the `sequences` row
 * locked until that transaction ends — minutes for a big file — and every "add student" at the front desk would
 * wait on it until its query timeout. So each chunk's codes are drawn in a short transaction of its own,
 * committed at once. When the import rolls back, giveBack() returns the numbers if nobody drew after them, so a
 * failed import normally leaves no gap in the codes.
 */
export class SeparateCodeReservations implements CodeSource {
  private readonly blocks: { seq: string; n: number; after: number }[] = [];
  /** set once the import transaction itself holds the counter row (a hook drew a number inside it) */
  private inTransaction = false;

  constructor(private readonly db: TenantDb) {}

  async take(tx: TenantConn, seq: string, n: number): Promise<string[]> {
    if (this.inTransaction) return nextSequence(tx, seq, n);
    let block: { codes: string[]; after: number };
    try {
      block = await this.db.transaction(async (t) => {
        // when the import transaction holds the row, waiting would never end: give up fast and draw inside it
        await t.execute(sql`set local lock_timeout = '3s'`);
        const codes = await nextSequence(t, seq, n);
        const r = await t.execute(sql`select next_value as "after" from sequences where code = ${seq}`);
        return { codes, after: Number((r.rows[0] as { after: number | string }).after) };
      });
    } catch (e) {
      // lock_not_available (the import holds the row), or no second connection free: draw inside the import
      if (pgCode(e) !== '55P03' && !/timeout|connect/i.test(e instanceof Error ? e.message : '')) throw e;
      this.inTransaction = true;
      return nextSequence(tx, seq, n);
    }
    this.blocks.push({ seq, n, after: block.after });
    return block.codes;
  }

  /** Return the reserved numbers, newest block first, while they are still the last ones drawn. Best effort. */
  async giveBack(): Promise<void> {
    while (this.blocks.length) {
      const b = this.blocks.pop()!;
      try {
        const r = await this.db.execute(sql`
          update sequences set next_value = next_value - ${b.n}::int
          where code = ${b.seq} and next_value = ${b.after}::int and reset = 'never'`);
        if (!r.rowCount) break; // someone drew after this block: the older ones cannot come back either
      } catch {
        break;
      }
    }
    this.blocks.length = 0;
  }
}
