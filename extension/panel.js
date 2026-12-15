// Gets a MakerWorld 3MF, switches its printer to the user's own OrcaSlicer
// printer, saves it, then offers to open it. Runs inside panel.html, which
// content.js shows in an iframe on MakerWorld.
//
// Why the extra click: OrcaSlicer's orcaslicer://open link only loads files
// it downloads over http(s), and a rewritten file only exists on disk. So the
// file is saved with chrome.downloads and opened with chrome.downloads.open,
// which macOS / Windows hand to the default 3MF app. Chrome allows that call
// only during a click in an extension page, which this panel is.

const $ = (id) => document.getElementById(id);
const job = JSON.parse(decodeURIComponent(location.hash.slice(1)));
// job: { url, payload, name, filename, printer, open, slicer }

const tell = (msg) => parent.postMessage({ mwt: msg }, '*');
$('close').onclick = () => tell('close');
$('icon').src = MWT_ICONS.iconUrl(job.open ? 'orcaslicer' : 'download', { onLight: true }) || '';

function show(title, detail = '', { progress, error } = {}) {
  $('title').textContent = title;
  $('detail').textContent = detail;
  document.body.classList.toggle('error', !!error);
  const bar = $('bar');
  bar.hidden = progress === undefined;
  bar.classList.toggle('indeterminate', progress === null);
  if (typeof progress === 'number') $('fill').style.width = Math.round(progress * 100) + '%';
}

function buttons(list) {
  $('actions').replaceChildren(
    ...list.map(([label, onclick, primary, title]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = onclick;
      if (title) b.title = title;
      if (primary) b.className = 'primary';
      return b;
    })
  );
  $('actions').querySelector('button')?.focus();
}

async function fetchWithProgress(url) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`MakerWorld's file server answered ${res.status}.`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > out.length) throw new Error('download was larger than announced');
    out.set(value, got);
    got += value.length;
    show('Getting the model…', `${(got / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB`, { progress: got / total });
  }
  return out.subarray(0, got);
}

function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const check = (item) => {
      if (!item) return;
      if (item.state === 'complete') { done(); resolve(item); }
      else if (item.state === 'interrupted') { done(); reject(new Error('Chrome stopped the download (' + (item.error || 'interrupted') + ').')); }
    };
    const onChanged = (delta) => {
      if (delta.id === id && delta.state) chrome.downloads.search({ id }, ([item]) => check(item));
    };
    const done = () => chrome.downloads.onChanged.removeListener(onChanged);
    chrome.downloads.onChanged.addListener(onChanged);
    chrome.downloads.search({ id }, ([item]) => check(item));
  });
}

async function run() {
  show('Getting the model…', job.name || '', { progress: null });
  const original = await fetchWithProgress(job.url);

  show(`Switching the printer to ${job.printer}…`, '', { progress: null });
  const { bytes, from } = await MWT_3MF.useLocalPrinter(original, job.printer);

  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' }));
  const id = await chrome.downloads.download({ url: blobUrl, filename: job.filename, conflictAction: 'uniquify' });
  const item = await waitForDownload(id);
  URL.revokeObjectURL(blobUrl);

  const fileName = item.filename.split(/[\\/]/).pop();
  const swap = from ? `${from} → ${job.printer}` : `Printer: ${job.printer}`;

  if (!job.open) {
    show('Saved to Downloads', `${fileName} · ${swap}`);
    buttons([['Show in folder', () => { chrome.downloads.show(id); tell('close'); }]]);
    return;
  }

  show(`Ready for ${job.printer}`, `${fileName} · ${swap}`);
  buttons([[`Open in ${job.slicer}`, () => {
    chrome.downloads.open(id);
    tell('close');
  }, true, "Opens with your computer's default app for .3mf files"]]);
}

run().catch((err) => {
  console.error(err);
  show("Couldn't switch the printer", err.message || String(err), { error: true });
  const list = [];
  if (job.open && job.payload) list.push([`Open with the Bambu profile`, () => tell('fallback'), true]);
  buttons(list);
});
