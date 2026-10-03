/** In-memory DNS for domain verification tests (implements the DnsLookup port of platform/dns-check.ts). */
import type { DnsLookup } from '../../src/platform/dns-check.js';

interface Zone {
  cname?: string[];
  a?: string[];
  /** each TXT record as its character-string chunks */
  txt?: string[][];
}

const noData = (name: string) => Object.assign(new Error(`queryX ENODATA ${name}`), { code: 'ENODATA' });

export class FakeDns implements DnsLookup {
  private readonly zones = new Map<string, Zone>();
  /** every name looked up, in order */
  readonly queried: string[] = [];

  /** Sets (replaces) the records of `name`. */
  set(name: string, zone: Zone): this {
    this.zones.set(name, zone);
    return this;
  }

  clear(): void {
    this.zones.clear();
    this.queried.length = 0;
  }

  async resolveCname(name: string): Promise<string[]> {
    return this.answer(name, (z) => z.cname);
  }

  async resolve4(name: string): Promise<string[]> {
    return this.answer(name, (z) => z.a);
  }

  async resolveTxt(name: string): Promise<string[][]> {
    return this.answer(name, (z) => z.txt);
  }

  private answer<T>(name: string, pick: (z: Zone) => T[] | undefined): T[] {
    this.queried.push(name);
    const found = this.zones.get(name);
    const list = found ? pick(found) : undefined;
    if (!list?.length) throw noData(name);
    return list;
  }
}
