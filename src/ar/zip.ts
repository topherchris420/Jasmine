import { crc32 } from 'node:zlib';

/**
 * A ZIP of uncompressed files. USDZ needs this form, with each file's contents starting on a 64-byte boundary. Dates are
 * fixed so the same files always give the same bytes.
 */
export function storeZip(files: { name: string; bytes: Uint8Array }[], align = 1): Uint8Array {
  const parts: Uint8Array[] = [], directory: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const start = at + 30 + name.length;
    // Padding is itself an extra field, whose header takes four bytes.
    const gap = (align - (start % align)) % align;
    const padding = gap === 0 ? 0 : gap < 4 ? gap + align : gap;
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x0800, 2);
    fields.writeUInt16LE(0x0021, 8);
    fields.writeUInt32LE(crc32(f.bytes), 10);
    fields.writeUInt32LE(f.bytes.byteLength, 14);
    fields.writeUInt32LE(f.bytes.byteLength, 18);
    fields.writeUInt16LE(name.length, 22);
    fields.writeUInt16LE(padding, 24);
    const extra = Buffer.alloc(padding);
    if (padding) {
      extra.writeUInt16LE(0x1986, 0);
      extra.writeUInt16LE(padding - 4, 2);
    }
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), fields, name, extra, f.bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    fields.copy(central, 6);
    central.writeUInt16LE(0, 30);
    central.writeUInt32LE(at, 42);
    directory.push(central, name);
    at = start + padding + f.bytes.byteLength;
  }
  const size = directory.reduce((n, d) => n + d.byteLength, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}
