// Run: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const MWT = require('../extension/targets.js');

// Build links exactly the way MakerWorld's bundle does.
const SIGNED = 'https://makerworld.bblmw.com/makerworld/model/X1/2918540/plate.3mf?at=1765&exp=1766&key=a%2Bb&sig=AbC/123=';
const NAME = 'Mini_Tripod_Pro_-_All_Parts';
const enc = encodeURIComponent(`${SIGNED}&name=${NAME}`);
const winLink = `bambustudio://open?file=${enc}`;
const macLink = `bambustudioopen://${enc}`;

test('parses the Windows/Linux link', () => {
  const l = MWT.parseBambuLink(winLink);
  assert.equal(l.url, SIGNED);
  assert.equal(l.name, NAME);
  assert.equal(l.payload, enc);
});

test('parses the macOS link', () => {
  const l = MWT.parseBambuLink(macLink);
  assert.equal(l.url, SIGNED);
  assert.equal(l.name, NAME);
});

test('parses a link without &name=', () => {
  const l = MWT.parseBambuLink(`bambustudio://open/?file=${encodeURIComponent(SIGNED)}`);
  assert.equal(l.url, SIGNED);
  assert.equal(l.name, '');
});

test('rejects non-https, garbage and other schemes', () => {
  assert.equal(MWT.parseBambuLink(`bambustudio://open?file=${encodeURIComponent('http://x.com/a.3mf')}`), null);
  assert.equal(MWT.parseBambuLink(`bambustudio://open?file=${encodeURIComponent('javascript:alert(1)')}`), null);
  assert.equal(MWT.parseBambuLink('bambustudio://open?file=%E0%A4%A'), null);
  assert.equal(MWT.parseBambuLink('bambusuite://open?file=' + enc), null);
  assert.equal(MWT.parseBambuLink('https://makerworld.com'), null);
});

test('OrcaSlicer gets the untouched MakerWorld payload', () => {
  const out = MWT.buildLaunchUrl(MWT.getTarget('orcaslicer'), MWT.parseBambuLink(macLink));
  assert.equal(out, `orcaslicer://open?file=${enc}`);
  // Orca's Downloader regex: ^(orcaslicer|...)://open[/]?\?file=
  assert.match(out, /^(orcaslicer|prusaslicer|bambustudio|cura):\/\/open[\/]?\?file=/i);
});

test('Cura gets the clean URL, without &name=', () => {
  const out = MWT.buildLaunchUrl(MWT.getTarget('cura'), MWT.parseBambuLink(winLink));
  assert.equal(out, `cura://open?file=${encodeURIComponent(SIGNED)}`);
  assert.equal(new URL(out).searchParams.get('file'), SIGNED);
});

test('custom template placeholders', () => {
  const l = MWT.parseBambuLink(winLink);
  const out = MWT.buildLaunchUrl(MWT.getTarget('custom'), l, 'x://o?u={url}&n={name}&r={rawurl}');
  assert.equal(out, `x://o?u=${encodeURIComponent(SIGNED)}&n=${NAME}&r=${SIGNED}`);
});

test('unknown target falls back to the default', () => {
  assert.equal(MWT.getTarget('nope').id, MWT.DEFAULTS.target);
});

test('download filename', () => {
  assert.equal(MWT.downloadFilename(MWT.parseBambuLink(winLink)), `${NAME}.3mf`);
  assert.equal(MWT.downloadFilename({ url: 'https://x.com/a.stl', name: 'thing.stl' }), 'thing.stl');
  assert.equal(MWT.downloadFilename({ url: 'https://x.com/a', name: '' }), 'makerworld-model.3mf');
  assert.equal(MWT.downloadFilename({ url: 'https://x.com/a', name: 'a/b:c' }), 'a_b_c.3mf');
});

test('custom templates must use a non-web scheme', () => {
  assert.ok(MWT.isSafeTemplate('orcaslicer://open?file={url}'));
  assert.ok(MWT.isSafeTemplate('elegoo-slicer://open?file={url}'));
  for (const bad of ['https://evil.com/?{url}', 'javascript:alert(1)', 'JavaScript:x', 'data:text/html,x', '{url}', '', null]) {
    assert.ok(!MWT.isSafeTemplate(bad), String(bad));
  }
});
