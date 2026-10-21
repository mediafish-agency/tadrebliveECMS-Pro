/**
 * A payment the reception screen sent without ever hearing back (no connection, a timeout, a 5xx): the server may well
 * have recorded it. Its Idempotency-Key is kept for the terminal session (memory + sessionStorage), so the next
 * collection for the same student goes out with the SAME key — the server then answers with the payment it already
 * recorded (or 409 idempotency_mismatch when the details differ), never a second payment. Cleared once a payment of that
 * student is confirmed, the mismatch shows the recorded receipt, or the cashier says the account was checked.
 * Pure (no Angular): unit-tested through pos.state.spec.ts.
 */
import { httpStatus } from '../attendance/attendance-sheet.state';

export interface UnconfirmedPayment {
  /** the Idempotency-Key of the attempt */
  key: string;
  studentId: number;
  /** shown in the notice */
  studentName: string;
  amount: number;
  method: string;
  /** ISO: when it was sent */
  at: string;
}

/** Where the attempt is kept (sessionStorage in the app, memory in tests). */
export interface UnconfirmedStore {
  read(): UnconfirmedPayment | null;
  write(value: UnconfirmedPayment | null): void;
}

export const UNCONFIRMED_STORAGE_KEY = 'ecms.pos.unconfirmed';

/**
 * The request may have reached the server and been recorded: no answer at all (0), a timeout (408 / 504), a server or
 * gateway error (5xx), or anything that is not an HTTP error. A 4xx answer (validation, permission, 409 mismatch, 429)
 * means it was not recorded by that request.
 */
export function isUnconfirmedFailure(e: unknown): boolean {
  const s = httpStatus(e);
  return s === null || s === 0 || s === 408 || s >= 500;
}

function valid(v: unknown): v is UnconfirmedPayment {
  const o = v as Partial<UnconfirmedPayment> | null;
  return !!o && typeof o.key === 'string' && !!o.key && typeof o.studentId === 'number' && typeof o.amount === 'number'
    && typeof o.method === 'string' && typeof o.studentName === 'string' && typeof o.at === 'string';
}

/** sessionStorage (this tab, until it is closed); every access guarded — a blocked storage keeps it in memory only. */
export function sessionUnconfirmedStore(): UnconfirmedStore {
  let memory: UnconfirmedPayment | null = null;
  const storage = (): Storage | null => {
    try {
      return typeof sessionStorage === 'undefined' ? null : sessionStorage;
    } catch {
      return null;
    }
  };
  try {
    const raw = storage()?.getItem(UNCONFIRMED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    memory = valid(parsed) ? parsed : null;
  } catch {
    memory = null;
  }
  return {
    read: () => memory,
    write: (value) => {
      memory = value;
      try {
        if (value) storage()?.setItem(UNCONFIRMED_STORAGE_KEY, JSON.stringify(value));
        else storage()?.removeItem(UNCONFIRMED_STORAGE_KEY);
      } catch {
        /* kept in memory for this page */
      }
    },
  };
}

/** A store in memory only (tests, and the default when the page gives none). */
export function memoryUnconfirmedStore(initial: UnconfirmedPayment | null = null): UnconfirmedStore {
  let value = initial;
  return { read: () => value, write: (v) => (value = v) };
}
