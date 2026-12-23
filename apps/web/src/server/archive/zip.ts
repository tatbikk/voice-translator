import 'server-only';
import { crc32 } from 'node:zlib';

// A minimal ZIP writer for «تنزيل الملف» (Phase 4, lot 4ك): entries stored as they are (a PDF or a scan compresses to nothing), names in
// UTF-8 (general purpose bit 11), sizes and checksums known before each entry is written, so that the archive is streamed one
// document at a time. Without the 64-bit extension: the caller keeps the whole below 4 GB and 65,535 entries.

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
const VERSION = 20;
const LIMIT = 0xffff_ffff;

interface Written {
  readonly name: Buffer;
  readonly crc: number;
  readonly size: number;
  readonly offset: number;
}

/** MS-DOS date and time of a day and hour in Morocco; the format knows no zone and starts in 1980. */
export interface ZipStamp {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

export class ZipWriter {
  private readonly entries: Written[] = [];
  private offset = 0;
  private readonly time: number;
  private readonly date: number;

  constructor(stamp: ZipStamp) {
    this.time = (stamp.hour << 11) | (stamp.minute << 5);
    this.date = ((Math.max(1980, stamp.year) - 1980) << 9) | (stamp.month << 5) | stamp.day;
  }

  /** The bytes of one entry, its header with it. */
  entry(name: string, bytes: Uint8Array): Buffer {
    const encoded = Buffer.from(name, 'utf8');
    const crc = crc32(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0);
    header.writeUInt16LE(VERSION, 4);
    header.writeUInt16LE(UTF8, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(this.time, 10);
    header.writeUInt16LE(this.date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(bytes.byteLength, 18);
    header.writeUInt32LE(bytes.byteLength, 22);
    header.writeUInt16LE(encoded.byteLength, 26);
    this.entries.push({ name: encoded, crc, size: bytes.byteLength, offset: this.offset });
    const out = Buffer.concat([header, encoded, bytes]);
    this.offset += out.byteLength;
    if (this.offset > LIMIT || this.entries.length > 0xffff) throw new Error('archive: beyond what the format holds');
    return out;
  }

  /** The central directory, which ends the archive. */
  end(): Buffer {
    const start = this.offset;
    const parts = this.entries.map((e) => {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(CENTRAL, 0);
      record.writeUInt16LE(VERSION, 4);
      record.writeUInt16LE(VERSION, 6);
      record.writeUInt16LE(UTF8, 8);
      record.writeUInt16LE(0, 10);
      record.writeUInt16LE(this.time, 12);
      record.writeUInt16LE(this.date, 14);
      record.writeUInt32LE(e.crc, 16);
      record.writeUInt32LE(e.size, 20);
      record.writeUInt32LE(e.size, 24);
      record.writeUInt16LE(e.name.byteLength, 28);
      record.writeUInt32LE(e.offset, 42);
      return Buffer.concat([record, e.name]);
    });
    const directory = Buffer.concat(parts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(END, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(directory.byteLength, 12);
    end.writeUInt32LE(start, 16);
    return Buffer.concat([directory, end]);
  }
}

// What a name of the archive never holds: a control or direction mark, a separator of folders, what a file system refuses.
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}/\\:*?"<>|]/gu;

/** A title as the name of a file: one line, no separator, no mark, bounded; the fallback when nothing is left of it. */
export function safeName(title: string | null, fallback: string, max = 80): string {
  const clean = (value: string) =>
    Array.from(value.normalize('NFC').replace(/\s+/gu, ' ').replace(FORBIDDEN, ' ').replace(/ +/g, ' '))
      .slice(0, max)
      .join('')
      .replace(/^[ .]+|[ .]+$/g, '');
  return clean(title ?? '') || clean(fallback) || 'document';
}
