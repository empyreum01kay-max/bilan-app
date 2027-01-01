// Baut eine ZIP-Datei im Browser, ohne Server. Jede Datei wird verkleinert, wenn das etwas bringt.
const Zip = {
  table: Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }),
  crc(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = this.table[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; },
  async pack(buffer) {
    const raw = new Blob([buffer]);
    try { const b = await new Response(raw.stream().pipeThrough(new CompressionStream('deflate-raw'))).blob(); if (b.size < raw.size) return [8, b]; } catch {}
    return [0, raw];
  },
  // list: [{ path, read() }], read liefert einen ArrayBuffer
  async build(list, progress = () => {}) {
    const parts = [], dir = [], d = new Date(), names = new Set();
    const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    let at = 0, dirSize = 0;
    for (let i = 0; i < list.length; i++) {
      progress(i + 1, list.length);
      const buffer = await list[i].read(), [method, data] = await this.pack(buffer);
      let path = list[i].path.normalize('NFC');
      for (let k = 2; names.has(path.toLowerCase()); k++) path = list[i].path.normalize('NFC').replace(/(\.[^./]*)?$/, ` (${k})$1`);
      names.add(path.toLowerCase());
      const name = new TextEncoder().encode(path), h = new DataView(new ArrayBuffer(26));
      // gemeinsamer Teil beider Köpfe: Version, UTF-8-Namen, Verfahren, Zeit, Prüfsumme, Größen, Namenslänge
      [[0, 20], [2, 0x800], [4, method], [6, time], [8, day], [22, name.length], [24, 0]].forEach(([o, v]) => h.setUint16(o, v, true));
      [[10, this.crc(new Uint8Array(buffer))], [14, data.size], [18, buffer.byteLength]].forEach(([o, v]) => h.setUint32(o, v, true));
      const end = new DataView(new ArrayBuffer(14)); end.setUint32(10, at, true);
      parts.push(new Uint8Array([80, 75, 3, 4]), h.buffer, name, data);
      dir.push(new Uint8Array([80, 75, 1, 2, 20, 0]), h.buffer, end.buffer, name);
      at += 30 + name.length + data.size; dirSize += 46 + name.length;
    }
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, list.length, true); e.setUint16(10, list.length, true); e.setUint32(12, dirSize, true); e.setUint32(16, at, true);
    return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
  }
};
