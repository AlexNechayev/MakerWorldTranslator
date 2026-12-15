// Run: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../extension/threemf.js');

// A project config shaped like MakerWorld's (Bambu Studio) one: lists laid out
// as [process, filament 1..n, printer].
const CONFIG = {
  printer_settings_id: 'Bambu Lab P1S 0.4 nozzle',
  print_settings_id: '0.20mm Standard @BBL X1C',
  filament_settings_id: ['Bambu ABS @BBL X1C', 'Generic PLA'],
  filament_colour: ['#000000', '#FFFF00'],
  inherits_group: ['', '', '', ''],
  different_settings_to_system: ['sparse_infill_density;wall_loops', '', '', ''],
  printable_area: ['0x0', '256x0', '256x256', '0x256'],
};

// Minimal ZIP writer for fixtures. Options mimic what real writers do.
function makeZip(files, { dataDescriptor = false, extra = false } = {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content, method = 8] of files) {
    const raw = Buffer.from(content);
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, 'utf8');
    const extraBuf = extra ? Buffer.from([0x55, 0x54, 0x05, 0x00, 0x01, 0, 0, 0, 0]) : Buffer.alloc(0);
    const crc = T.crc32(raw);
    const flags = 0x0800 | (dataDescriptor ? 0x0008 : 0);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(dataDescriptor ? 0 : crc, 14);
    local.writeUInt32LE(dataDescriptor ? 0 : data.length, 18);
    local.writeUInt32LE(dataDescriptor ? 0 : raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(extraBuf.length, 28);
    const desc = Buffer.alloc(dataDescriptor ? 16 : 0);
    if (dataDescriptor) {
      desc.writeUInt32LE(0x08074b50, 0);
      desc.writeUInt32LE(crc, 4);
      desc.writeUInt32LE(data.length, 8);
      desc.writeUInt32LE(raw.length, 12);
    }
    parts.push(local, nameBuf, extraBuf, data, desc);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(extraBuf.length, 30);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf, extraBuf);
    offset += local.length + nameBuf.length + extraBuf.length + data.length + desc.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cdBuf, end]));
}

const MODEL = '<?xml version="1.0"?><model>' + 'x'.repeat(5000) + '</model>';
const files = () => [
  ['[Content_Types].xml', '<Types/>'],
  ['3D/3dmodel.model', MODEL],
  ['Metadata/project_settings.config', JSON.stringify(CONFIG)],
  ['Auxiliaries/Model Pictures/Bild ü.webp', 'not really a picture', 0],
];

async function readAll(bytes) {
  const out = {};
  for (const e of T.readEntries(bytes)) out[e.name] = Buffer.from(await T.readEntryBytes(e)).toString('utf8');
  return out;
}

test('retargetPrinter points the printer slot at the local preset', () => {
  const out = T.retargetPrinter(CONFIG, 'ZeroG Mercury One.1 KE');
  assert.equal(out.printer_settings_id, 'ZeroG Mercury One.1 KE');
  assert.deepEqual(out.inherits_group, ['', '', '', 'ZeroG Mercury One.1 KE']);
  assert.deepEqual(out.different_settings_to_system, ['sparse_infill_density;wall_loops', '', '', T.PLACEHOLDER_KEY]);
  // Everything else is untouched, and the input is not mutated.
  assert.equal(out.print_settings_id, CONFIG.print_settings_id);
  assert.equal(CONFIG.printer_settings_id, 'Bambu Lab P1S 0.4 nozzle');
});

test('retargetPrinter pads short lists', () => {
  const out = T.retargetPrinter({ ...CONFIG, inherits_group: undefined, different_settings_to_system: [''] }, 'P');
  assert.deepEqual(out.inherits_group, ['', '', '', 'P']);
  assert.deepEqual(out.different_settings_to_system, ['', '', '', T.PLACEHOLDER_KEY]);
});

for (const opts of [{}, { dataDescriptor: true, extra: true }]) {
  test(`useLocalPrinter rewrites only the settings ${JSON.stringify(opts)}`, async () => {
    const input = makeZip(files(), opts);
    const { bytes, from } = await T.useLocalPrinter(input, '  Creality Ender-3 V3 KE (0.4 nozzle) ');
    assert.equal(from, 'Bambu Lab P1S 0.4 nozzle');

    const before = await readAll(input);
    const after = await readAll(bytes);
    assert.deepEqual(Object.keys(after), Object.keys(before));
    for (const name of Object.keys(before)) {
      if (name !== T.SETTINGS_PATH) assert.equal(after[name], before[name], name);
    }
    const cfg = JSON.parse(after[T.SETTINGS_PATH]);
    assert.equal(cfg.printer_settings_id, 'Creality Ender-3 V3 KE (0.4 nozzle)');
    assert.equal(cfg.inherits_group[3], 'Creality Ender-3 V3 KE (0.4 nozzle)');

    // An independent ZIP reader agrees the archive is intact (CRCs included).
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mwt-')), 'out.3mf');
    fs.writeFileSync(tmp, bytes);
    execFileSync('unzip', ['-tq', tmp]);
  });
}

test('useLocalPrinter refuses files it cannot handle', async () => {
  await assert.rejects(T.useLocalPrinter(new Uint8Array([1, 2, 3]), 'P'), /not a ZIP/);
  await assert.rejects(T.useLocalPrinter(makeZip([['3D/3dmodel.model', MODEL]]), 'P'), /no project settings/);
  await assert.rejects(T.useLocalPrinter(makeZip(files()), '  '), /no printer name/);
});

test('crc32 matches zlib', () => {
  const data = Buffer.from('MakerWorld Translator');
  assert.equal(T.crc32(data), zlib.crc32(data));
});
