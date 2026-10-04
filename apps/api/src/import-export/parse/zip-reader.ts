import { createInflateRaw } from 'node:zlib';

/**
 * Bounded read access to the parts of an .xlsx (a zip) held in memory.
 *
 * The central directory is the only index used (like Excel and JSZip). Nothing is inflated up front: a part is
 * inflated chunk by chunk while its consumer reads it, and the inflated bytes are COUNTED — the sizes a zip
 * declares are never trusted, so a few KB that expand to gigabytes (a zip bomb) stop at the limit with
 * ZipLimitError instead of filling the heap.
 */
export interface ZipLimits {
  /** central-directory entries (a workbook has a few dozen parts) */
  maxEntries: number;
  /** inflated bytes of one part (default; read() can lower it per part) */
  maxPartBytes: number;
  /** inflated bytes of all the parts read from this archive together */
  maxTotalBytes: number;
}

/** A limit was reached: the file asks for more work than an import allows. */
export class ZipLimitError extends Error {
  override readonly name = 'ZipLimitError';
}

/** Not a zip we can read (truncated, zip64, multi-disk, encrypted, unknown compression, missing part). */
export class ZipFormatError extends Error {
  override readonly name = 'ZipFormatError';
}

interface Entry {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  declaredSize: number;
  dataStart: number;
}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN = 22;
const CHUNK = 64 * 1024;

/** OPC part names are case-insensitive and may be written with a leading slash. */
const partKey = (name: string) => name.replace(/^\/+/, '').toLowerCase();

export class ZipReader {
  private readonly entries = new Map<string, Entry>();
  private inflated = 0;

  constructor(private readonly buf: Buffer, private readonly limits: ZipLimits) {
    this.readCentralDirectory();
  }

  has(name: string): boolean {
    return this.entries.has(partKey(name));
  }

  /** Inflated bytes handed out so far (all parts). */
  get inflatedBytes(): number {
    return this.inflated;
  }

  /**
   * The part's bytes, inflated as they are consumed (64 KB chunks). Throws ZipLimitError as soon as the part
   * passes `maxBytes` or the archive passes maxTotalBytes; stopping the iteration early stops the inflation.
   */
  async *read(name: string, maxBytes = this.limits.maxPartBytes): AsyncGenerator<Buffer> {
    const e = this.entries.get(partKey(name));
    if (!e) throw new ZipFormatError(`missing part ${name}`);
    if (e.flags & 0x1) throw new ZipFormatError('encrypted zip entry');
    const cap = Math.min(maxBytes, this.limits.maxPartBytes);
    if (e.declaredSize > cap) throw new ZipLimitError(`part ${name} declares ${e.declaredSize} bytes`);
    let size = 0;
    const count = (n: number) => {
      size += n;
      this.inflated += n;
      if (size > cap) throw new ZipLimitError(`part ${name} inflates past ${cap} bytes`);
      if (this.inflated > this.limits.maxTotalBytes) throw new ZipLimitError(`archive inflates past ${this.limits.maxTotalBytes} bytes`);
    };
    const data = this.buf.subarray(e.dataStart, e.dataStart + e.compressedSize);
    if (e.method === 0) {
      for (let i = 0; i < data.length; i += CHUNK) {
        const chunk = data.subarray(i, i + CHUNK);
        count(chunk.length);
        yield chunk;
      }
      return;
    }
    if (e.method !== 8) throw new ZipFormatError(`compression method ${e.method}`);
    const inflate = createInflateRaw({ chunkSize: CHUNK });
    inflate.end(data);
    try {
      for await (const chunk of inflate as AsyncIterable<Buffer>) {
        count(chunk.length);
        yield chunk;
      }
    } catch (err) {
      if (err instanceof ZipLimitError) throw err;
      throw new ZipFormatError(`corrupt part ${name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      inflate.destroy();
    }
  }

  private readCentralDirectory(): void {
    const b = this.buf;
    const eocd = this.findEndOfCentralDirectory();
    if (b.readUInt16LE(eocd + 4) !== 0 || b.readUInt16LE(eocd + 6) !== 0) throw new ZipFormatError('multi-disk zip');
    const count = b.readUInt16LE(eocd + 10);
    const cdSize = b.readUInt32LE(eocd + 12);
    const cdOffset = b.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ZipFormatError('zip64');
    if (count > this.limits.maxEntries) throw new ZipLimitError(`${count} zip entries`);
    if (cdOffset + cdSize > eocd) throw new ZipFormatError('central directory out of bounds');

    let p = cdOffset;
    for (let i = 0; i < count; i++) {
      if (p + 46 > eocd || b.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipFormatError('bad central directory entry');
      const flags = b.readUInt16LE(p + 8);
      const method = b.readUInt16LE(p + 10);
      const compressedSize = b.readUInt32LE(p + 20);
      const declaredSize = b.readUInt32LE(p + 24);
      const nameLen = b.readUInt16LE(p + 28);
      const extraLen = b.readUInt16LE(p + 30);
      const commentLen = b.readUInt16LE(p + 32);
      const local = b.readUInt32LE(p + 42);
      if (p + 46 + nameLen > eocd) throw new ZipFormatError('bad entry name');
      const name = b.toString('utf8', p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;
      if (compressedSize === 0xffffffff || declaredSize === 0xffffffff || local === 0xffffffff) throw new ZipFormatError('zip64 entry');
      if (local + 30 > b.length || b.readUInt32LE(local) !== LOCAL_SIG) throw new ZipFormatError('bad local header');
      const dataStart = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      if (dataStart + compressedSize > b.length) throw new ZipFormatError('entry data out of bounds');
      if (name.endsWith('/')) continue; // directory
      const key = partKey(name);
      if (this.entries.has(key)) throw new ZipFormatError(`duplicate part ${name}`);
      this.entries.set(key, { name, flags, method, compressedSize, declaredSize, dataStart });
    }
  }

  private findEndOfCentralDirectory(): number {
    const b = this.buf;
    const stop = Math.max(0, b.length - EOCD_MIN - 0xffff);
    for (let i = b.length - EOCD_MIN; i >= stop; i--) {
      if (b.readUInt32LE(i) === EOCD_SIG) return i;
    }
    throw new ZipFormatError('not a zip (no end of central directory)');
  }
}
