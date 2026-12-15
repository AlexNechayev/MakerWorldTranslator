// Rewrites a MakerWorld (Bambu Studio) 3MF so OrcaSlicer opens it with one
// of the user's own printer profiles instead of the Bambu printer.
//
// A 3MF is a ZIP. The slicer settings live in Metadata/project_settings.config
// (JSON). In it, "inherits_group" and "different_settings_to_system" are lists
// laid out as [process, filament 1..n, printer]. When OrcaSlicer loads the
// printer it takes every key that is NOT listed in the printer's
// different_settings_to_system entry from the preset named by its
// inherits_group entry (Preset::load_external_config). So pointing both
// printer_settings_id and the printer's inherits entry at the user's preset,
// with a placeholder "different" key, makes the loaded printer equal that
// preset, and OrcaSlicer selects it instead of creating a Bambu copy.
//
// Pure functions plus Web streams: runs in the extension and in Node 18+.

(function (root) {
  const SETTINGS_PATH = 'Metadata/project_settings.config';
  // Not a real setting; it only makes the "different" list non-empty.
  const PLACEHOLDER_KEY = 'mwt_use_local_printer';

  // ---- printer rewrite ------------------------------------------------------

  function retargetPrinter(config, printerName) {
    const out = { ...config };
    const filaments = Array.isArray(out.filament_colour) ? out.filament_colour.length : 0;
    if (!filaments) throw new Error('project settings have no filaments');
    const printerIdx = filaments + 1;

    const fit = (list) => {
      const a = Array.isArray(list) ? [...list] : [];
      while (a.length < filaments + 2) a.push('');
      return a;
    };

    out.inherits_group = fit(out.inherits_group);
    out.different_settings_to_system = fit(out.different_settings_to_system);

    out.printer_settings_id = printerName;
    out.inherits_group[printerIdx] = printerName;
    out.different_settings_to_system[printerIdx] = PLACEHOLDER_KEY;
    return out;
  }

  // ---- ZIP ------------------------------------------------------------------

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function readEntries(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    // End of central directory: scan back over a possible comment (max 64 KiB).
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a ZIP file');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || p === 0xffffffff) throw new Error('ZIP64 archives are not supported');

    const dec = new TextDecoder();
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory');
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const e = {
        versionMadeBy: dv.getUint16(p + 4, true),
        versionNeeded: dv.getUint16(p + 6, true),
        flags: dv.getUint16(p + 8, true),
        method: dv.getUint16(p + 10, true),
        time: dv.getUint16(p + 12, true),
        date: dv.getUint16(p + 14, true),
        crc: dv.getUint32(p + 16, true),
        compSize: dv.getUint32(p + 20, true),
        size: dv.getUint32(p + 24, true),
        internalAttr: dv.getUint16(p + 36, true),
        externalAttr: dv.getUint32(p + 38, true),
        localOffset: dv.getUint32(p + 42, true),
        nameBytes: buf.subarray(p + 46, p + 46 + nameLen),
      };
      if (e.compSize === 0xffffffff || e.size === 0xffffffff || e.localOffset === 0xffffffff)
        throw new Error('ZIP64 archives are not supported');
      e.name = dec.decode(e.nameBytes);
      const lp = e.localOffset;
      if (dv.getUint32(lp, true) !== 0x04034b50) throw new Error('bad local header');
      const dataStart = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true);
      e.data = buf.subarray(dataStart, dataStart + e.compSize);
      entries.push(e);
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function readEntryBytes(entry) {
    if (entry.method === 0) return entry.data;
    if (entry.method === 8) return inflateRaw(entry.data);
    throw new Error(`unsupported compression method ${entry.method}`);
  }

  // Writes entries back with fresh headers (no data descriptors, no extras).
  function writeZip(entries) {
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const e of entries) {
      const local = new Uint8Array(30 + e.nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, e.versionNeeded, true);
      lv.setUint16(6, e.flags & ~0x0008, true); // sizes are in the header now
      lv.setUint16(8, e.method, true);
      lv.setUint16(10, e.time, true);
      lv.setUint16(12, e.date, true);
      lv.setUint32(14, e.crc, true);
      lv.setUint32(18, e.data.length, true);
      lv.setUint32(22, e.size, true);
      lv.setUint16(26, e.nameBytes.length, true);
      local.set(e.nameBytes, 30);

      const cd = new Uint8Array(46 + e.nameBytes.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, e.versionMadeBy, true);
      cv.setUint16(6, e.versionNeeded, true);
      cv.setUint16(8, e.flags & ~0x0008, true);
      cv.setUint16(10, e.method, true);
      cv.setUint16(12, e.time, true);
      cv.setUint16(14, e.date, true);
      cv.setUint32(16, e.crc, true);
      cv.setUint32(20, e.data.length, true);
      cv.setUint32(24, e.size, true);
      cv.setUint16(28, e.nameBytes.length, true);
      cv.setUint16(36, e.internalAttr, true);
      cv.setUint32(38, e.externalAttr, true);
      cv.setUint32(42, offset, true);
      cd.set(e.nameBytes, 46);

      chunks.push(local, e.data);
      central.push(cd);
      offset += local.length + e.data.length;
      if (offset > 0xffffffff) throw new Error('file too large');
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const out = new Uint8Array(offset + cdSize + 22);
    let p = 0;
    for (const c of [...chunks, ...central, end]) { out.set(c, p); p += c.length; }
    return out;
  }

  // ---- public ---------------------------------------------------------------

  // Returns { bytes, from } where from is the printer the file was made for.
  async function useLocalPrinter(input, printerName) {
    if (!printerName || !printerName.trim()) throw new Error('no printer name');
    const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
    const entries = readEntries(buf);
    const entry = entries.find((e) => e.name === SETTINGS_PATH);
    if (!entry) throw new Error('this 3MF has no project settings');

    const config = JSON.parse(new TextDecoder().decode(await readEntryBytes(entry)));
    const from = config.printer_settings_id || '';
    const json = new TextEncoder().encode(JSON.stringify(retargetPrinter(config, printerName.trim()), null, 4));

    Object.assign(entry, {
      method: 0, // stored: small file, no need to recompress
      flags: entry.flags & ~0x0008,
      versionNeeded: Math.max(entry.versionNeeded, 10),
      data: json,
      size: json.length,
      crc: crc32(json),
    });
    return { bytes: writeZip(entries), from };
  }

  const api = { useLocalPrinter, retargetPrinter, readEntries, readEntryBytes, crc32, SETTINGS_PATH, PLACEHOLDER_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MWT_3MF = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
