import { inflateRawSync, deflateRawSync } from 'node:zlib';

const table = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
  return n >>> 0;
});
const crc32 = bytes => { let n = 0xffffffff; for (const byte of bytes) n = table[(n ^ byte) & 255] ^ n >>> 8; return (n ^ 0xffffffff) >>> 0; };
const archiveMessages = {
  'entry-too-large': 'Un archivo interno del paquete supera el límite de tamaño permitido.',
  'expanded-too-large': 'El paquete descomprimido supera el límite de memoria permitido.',
  'unsupported-compression': 'El paquete utiliza un método de compresión no compatible.',
  'encrypted-entry': 'El paquete contiene un archivo cifrado que no puede procesarse.',
  'invalid-path': 'El paquete contiene una ruta de archivo no permitida.',
  'duplicate-entry': 'El paquete contiene nombres de archivo duplicados.',
  'entry-integrity': 'La integridad de un archivo del paquete no es válida.'
};

export function read3mfArchive(bytes, { maxEntries = 30000, maxExpanded = 256 * 1024 * 1024, maxEntry = 64 * 1024 * 1024, archiveRole = 'unknown' } = {}) {
  const limits = { maxCompressed: 40 * 1024 * 1024, maxEntries, maxExpanded, maxEntry };
  const fail = (reason, detail = {}) => { throw Object.assign(new Error(archiveMessages[reason] || 'El archivo 3MF o de parámetros no es válido o supera los límites admitidos.'), {
    code: 'FLOWSLICER_ARCHIVE_INVALID', category: 'technical',
    technical: { stage: 'archive-read', archiveRole, reason, compressedBytes: Buffer.isBuffer(bytes) ? bytes.length : null, limits, ...detail }
  }); };
  if (!Buffer.isBuffer(bytes) || bytes.length < 22) return fail('invalid-buffer');
  if (bytes.length > limits.maxCompressed) return fail('compressed-too-large');
  let end = -1;
  for (let n = bytes.length - 22; n >= Math.max(0, bytes.length - 65557); n--) if (bytes.readUInt32LE(n) === 0x06054b50 && n + 22 + bytes.readUInt16LE(n + 20) === bytes.length) { end = n; break; }
  if (end < 0) return fail('directory-not-found');
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) return fail('multi-disk-archive');
  const count = bytes.readUInt16LE(end + 10), directorySize = bytes.readUInt32LE(end + 12);
  let p = bytes.readUInt32LE(end + 16), expanded = 0;
  const directoryStart = p;
  if (count > maxEntries) return fail('too-many-entries', { entryCount: count });
  if (p + directorySize !== end) return fail('invalid-directory');
  const result = new Map();
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || bytes.readUInt32LE(p) !== 0x02014b50) return fail('invalid-entry-header', { entryIndex: i });
    const flags = bytes.readUInt16LE(p + 8), method = bytes.readUInt16LE(p + 10), crc = bytes.readUInt32LE(p + 16);
    const packed = bytes.readUInt32LE(p + 20), size = bytes.readUInt32LE(p + 24);
    const nl = bytes.readUInt16LE(p + 28), el = bytes.readUInt16LE(p + 30), cl = bytes.readUInt16LE(p + 32), local = bytes.readUInt32LE(p + 42);
    if (p + 46 + nl + el + cl > end) return fail('invalid-entry-header', { entryIndex: i });
    const name = bytes.subarray(p + 46, p + 46 + nl).toString('utf8');
    const detail = { entryIndex: i, entryName: name.slice(0, 240), flags, compressionMethod: method, packedBytes: packed, expandedBytes: size, totalExpandedBytes: expanded + size };
    if (flags & 1) return fail('encrypted-entry', detail);
    if (![0, 8].includes(method)) return fail('unsupported-compression', detail);
    if (size > maxEntry) return fail('entry-too-large', detail);
    if (expanded + size > maxExpanded) return fail('expanded-too-large', detail);
    if (!name || name.startsWith('/') || /[\\\x00]/.test(name) || name.split('/').includes('..')) return fail('invalid-path', detail);
    if (result.has(name)) return fail('duplicate-entry', detail);
    if (local + 30 > directoryStart || bytes.readUInt32LE(local) !== 0x04034b50) return fail('invalid-local-header', detail);
    const offset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (offset + packed > directoryStart) return fail('invalid-entry-offset', detail);
    const source = bytes.subarray(offset, offset + packed);
    let data;
    try { data = method === 0 ? Buffer.from(source) : inflateRawSync(source, { maxOutputLength: Math.min(maxEntry, maxExpanded - expanded) }); } catch { return fail('decompression-failed', detail); }
    if (data.length !== size || crc32(data) !== crc) return fail('entry-integrity', { ...detail, actualExpandedBytes: data.length });
    expanded += size;
    result.set(name, data); p += 46 + nl + el + cl;
  }
  if (p !== end) return fail('directory-entry-count-mismatch');
  return result;
}

export function write3mfArchive(entries) {
  const locals = [], directory = []; let offset = 0;
  for (const [name, value] of entries) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value), key = Buffer.from(name), compressed = deflateRawSync(bytes), crc = crc32(bytes);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(compressed.length, 18); h.writeUInt32LE(bytes.length, 22); h.writeUInt16LE(key.length, 26);
    locals.push(h, key, compressed);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(compressed.length, 20); c.writeUInt32LE(bytes.length, 24); c.writeUInt16LE(key.length, 28); c.writeUInt32LE(offset, 42);
    directory.push(c, key); offset += h.length + key.length + compressed.length;
  }
  const cd = Buffer.concat(directory), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.size, 8); end.writeUInt16LE(entries.size, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
