/**
 * The desktop's local store must agree with the server byte for byte (docs/CONTRACTS.md «The proof on an operation», «PIN verifier»). This file runs
 * the server's own code (ops.ts opHash, pins.ts) over fixed inputs and compares with the vectors the Rust side asserts
 * (apps/desktop/src-tauri/src/offline/vectors.json, read by src/offline/tests.rs). If the server's format moves, this fails here; if the Rust moves, there.
 * After a change on purpose: UPDATE_OFFLINE_VECTORS=1 npx vitest run scripts/test/desktop-offline-vectors.spec.ts, and both sides must pass again.
 */
import { createHash, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OFFLINE_LIMITS, OFFLINE_NO_RE, OFFLINE_OP_VERSION, OFFLINE_PATHS, OfflineOpSchema, type OfflineOp } from '@ecms/shared';
import { opHash } from '../../apps/api/src/modules/offline/ops.js';
import { checkPin, opProof, pinKey, snapshotVerifier } from '../../apps/api/src/modules/offline/pins.js';

const FILE = resolve(__dirname, '../../apps/desktop/src-tauri/src/offline/vectors.json');
const ID = '3f2b8c1e-7a4d-4e9b-8c21-5d6e7f809a1b';
const ID2 = 'a1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5d';

const head = `"v":1,"kind":"payment.collect","staffId":7,"at":"2026-10-31T10:11:12.345Z","offsetMs":-1500`;
/** Raw JSON text, because the literals matter (-0, 1e21, a key order): both sides parse this very text. */
const RAW_OPS = [
  // the three ways of having no number, and a number
  `{"id":"${ID}",${head},"body":{"amount":250.5,"studentId":12}}`,
  `{"id":"${ID}",${head},"no":null,"body":{"studentId":12,"amount":250.5}}`,
  `{"id":"${ID}",${head},"no":"OFF-3-17","body":{"amount":250.5,"studentId":12},"proof":"ignored by the hash"}`,
  // what JavaScript's JSON.stringify writes for a number
  `{"id":"${ID2}",${head},"no":"OFF-3-18","body":{"a":1.0,"b":-0,"c":0.1,"d":1e21,"e":1e-7,"f":123456789012345680000,"g":1.7976931348623157e308,"h":5e-324,"i":0.000001,"j":100,"k":-1.5e-10,"l":9007199254740993,"m":0.30000000000000004,"n":1E3,"o":2.5e+2}}`,
  // keys: integer-like ones first, ascending, as a JavaScript object keeps them; the rest by UTF-16 code units, where U+FF5E sorts after an astral letter's surrogate
  `{"id":"${ID2}",${head},"no":null,"body":{"z":1,"10":"ten","9":"nine","01":"leading zero","-1":"negative","4294967294":"last index","4294967295":"not an index","～":"fullwidth tilde","𝒜":"astral","a":{"b":[{"y":1,"x":[2,{"q":null,"p":true}]},false]},"":"empty key"}}`,
  // strings: what JSON.stringify escapes, and what it leaves alone
  `{"id":"${ID2}",${head},"no":null,"body":{"name":"أحمد \\"الأول\\"","ctl":"\\u0001\\b\\t\\n\\f\\r\\u001f","slash":"a/b\\\\c","sep":"\\u2028\\u2029","del":"\\u007f","emoji":"\\ud83d\\ude00"}}`,
  // another kind and shapes the server keeps for review
  `{"id":"${ID}","v":999,"kind":"future.kind","staffId":1,"at":"2026-01-01T00:00:00+02:00","offsetMs":0,"no":null,"body":{}}`,
];

const PINS = [
  { pin: '4821', wrong: '4822', salt: '000102030405060708090a0b0c0d0e0f', n: 32768, r: 8, p: 1 },
  { pin: '019283', wrong: '019284', salt: 'f0e1d2c3b4a5968778695a4b3c2d1e0f', n: 1024, r: 4, p: 2 },
];

const b64 = (b: Buffer) => b.toString('base64');

/** ops.ts `canonical`, written out here so the vector can show the text; the test below ties it to the server's hash. */
function canonicalText(op: OfflineOp): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const { id: _i, proof: _p, ...rest } = op;
  return JSON.stringify(walk({ ...rest, no: rest.no ?? null }));
}

/** A fixed list of doubles: how Rust and JavaScript each write the same bits. */
function numbers(): { bits: string; js: string }[] {
  const out: { bits: string; js: string }[] = [];
  const view = new DataView(new ArrayBuffer(8));
  const add = (x: number) => {
    view.setFloat64(0, x);
    out.push({ bits: view.getBigUint64(0).toString(16).padStart(16, '0'), js: JSON.stringify(x) });
  };
  for (const x of [0, -0, 1, -1, 0.1, 0.2, 0.1 + 0.2, 1e21, 1e20, 999999999999999900000, 1e-6, 1e-7, 1.5e-7, 123.456, 2 ** 53, 2 ** 53 + 2, -(2 ** 31), 5e-324, Number.MAX_VALUE, Number.EPSILON, 1 / 3, 100, 1000000, 250.75]) add(x);
  // an LCG, so the list never changes: all exponents, and money-like values
  let s = 0x2545f4914f6cdd1dn;
  const next = () => (s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn);
  for (let i = 0; i < 300; i++) {
    view.setBigUint64(0, next());
    const x = view.getFloat64(0);
    if (Number.isFinite(x)) add(x);
  }
  for (let i = 0; i < 100; i++) add(Number(next() % 100000000n) / 100);
  return out;
}

function build() {
  const pin = PINS.map(({ pin, wrong, salt, n, r, p }) => {
    const s = Buffer.from(salt, 'hex');
    const key = scryptSync(pin, s, 32, { N: n, r, p, maxmem: 256 * 1024 * 1024 });
    const stored = `scrypt$${n}$${r}$${p}$${b64(s)}$${b64(key)}`;
    return { pin, wrong, stored, snapshot: snapshotVerifier(stored), key: b64(key) };
  });
  const key = Buffer.from(pin[0]!.key, 'base64');
  const ops = RAW_OPS.map((raw) => {
    const op = OfflineOpSchema.parse(JSON.parse(raw));
    const hash = opHash(op);
    return { raw, canonical: canonicalText(op), hash, proof: opProof(key, op.id, hash) };
  });
  return {
    note: 'Generated by scripts/test/desktop-offline-vectors.spec.ts from the server\'s own code. Do not edit by hand.',
    opVersion: OFFLINE_OP_VERSION,
    snapshotPath: OFFLINE_PATHS.snapshot,
    pinMin: OFFLINE_LIMITS.pinMin,
    pinMax: OFFLINE_LIMITS.pinMax,
    offlineNoMax: OFFLINE_LIMITS.offlineNoMax,
    proofKey: pin[0]!.key,
    pin,
    ops,
    numbers: numbers(),
  };
}

describe('the desktop\'s vectors come from the server\'s code', () => {
  const built = build();

  it('the file is what the server\'s code gives today', () => {
    if (process.env.UPDATE_OFFLINE_VECTORS) writeFileSync(FILE, `${JSON.stringify(built, null, 1)}\n`);
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(built)));
  });

  it('the canonical text shown is the one the server hashes', () => {
    for (const o of built.ops) expect(createHash('sha256').update(o.canonical, 'utf8').digest('hex'), o.raw).toBe(o.hash);
    // the three ways of having no number and the same body in another order hash as one, but a number does not
    expect(built.ops[0]!.hash).toBe(built.ops[1]!.hash);
    expect(built.ops[2]!.hash).not.toBe(built.ops[0]!.hash);
  });

  it('a PIN\'s check works on the server\'s own functions, and a wrong PIN gets no key', async () => {
    for (const p of built.pin) {
      expect(await checkPin(p.pin, p.stored)).toBe(true);
      expect((await pinKey(p.pin, p.snapshot))?.toString('base64')).toBe(p.key);
      expect((await pinKey(p.pin, p.stored))?.toString('base64')).toBe(p.key);
      expect(await pinKey(p.wrong, p.snapshot)).toBeNull();
      expect(p.snapshot).not.toContain(p.key);
    }
  }, 60_000);

  it('the temporary number\'s shape is the one the store makes', () => {
    expect(OFFLINE_NO_RE.test('OFF-3-17')).toBe(true);
    expect(OFFLINE_NO_RE.test('OFF-999999999-999999999999')).toBe(true);
    expect('OFF-999999999-999999999999'.length).toBeLessThanOrEqual(OFFLINE_LIMITS.offlineNoMax);
  });

  it('a __proto__ key does not survive the server\'s schema at the top of a body, so the store refuses it everywhere', () => {
    const op = OfflineOpSchema.parse(JSON.parse(`{"id":"${ID}",${head},"body":{"__proto__":1,"a":2}}`));
    expect(Object.keys(op.body)).toEqual(['a']);
  });
});
