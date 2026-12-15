const MWT = globalThis.MWT;
const $ = (id) => document.getElementById(id);

function render(settings) {
  const box = $('targets');
  box.replaceChildren();
  for (const t of MWT.TARGETS) {
    const label = document.createElement('label');
    label.className = 'option';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'target';
    input.value = t.id;
    input.checked = settings.target === t.id;
    const text = document.createElement('span');
    const title = document.createElement('b');
    const iconUrl = MWT_ICONS.iconUrl(t.id, { onLight: true });
    if (iconUrl) {
      const img = document.createElement('img');
      img.src = iconUrl;
      img.alt = '';
      title.append(img);
    }
    title.append(t.label);
    const note = document.createElement('small');
    note.textContent = t.note;
    text.append(title, note);
    label.append(input, text);
    box.append(label);
  }
  $('custom').value = settings.customTemplate;
  $('relabel').checked = settings.relabel;
  $('show-icon').checked = settings.showIcon;
  $('show-icon').disabled = !settings.relabel;
  syncCustom(settings.target);

  $('printer').value = settings.printer || settings.printerName;
  const mode = settings.printer ? 'mine' : 'bambu';
  document.querySelector(`input[name=printer-mode][value=${mode}]`).checked = true;
  syncPrinter(settings.target, mode);
}

function syncPrinter(target, mode) {
  $('printer-section').hidden = !MWT.supportsPrinterSwitch(MWT.getTarget(target));
  $('printer-wrap').hidden = mode !== 'mine';
}

function currentTarget() {
  return document.querySelector('input[name=target]:checked')?.value;
}

function currentMode() {
  return document.querySelector('input[name=printer-mode]:checked')?.value;
}

// Only an active "My printer" choice with a name switches printers.
function savePrinter() {
  const name = $('printer').value.trim();
  chrome.storage.sync.set({ printerName: name, printer: currentMode() === 'mine' ? name : '' });
}

function syncCustom(target) {
  $('custom-wrap').hidden = target !== 'custom';
  $('custom-error').hidden = MWT.isSafeTemplate($('custom').value);
}

chrome.storage.sync.get(MWT.DEFAULTS, render);

$('form').addEventListener('change', (e) => {
  if (e.target.name === 'target') {
    chrome.storage.sync.set({ target: e.target.value });
    syncCustom(e.target.value);
    syncPrinter(e.target.value, currentMode());
  } else if (e.target.name === 'printer-mode') {
    syncPrinter(currentTarget(), e.target.value);
    savePrinter();
    if (e.target.value === 'mine') $('printer').focus();
  } else if (e.target.id === 'relabel') {
    chrome.storage.sync.set({ relabel: e.target.checked });
    $('show-icon').disabled = !e.target.checked;
  } else if (e.target.id === 'show-icon') {
    chrome.storage.sync.set({ showIcon: e.target.checked });
  }
});

// Debounced: chrome.storage.sync allows a limited number of writes per minute.
let printerTimer;
$('printer').addEventListener('input', () => {
  clearTimeout(printerTimer);
  printerTimer = setTimeout(savePrinter, 400);
});
$('printer').addEventListener('change', savePrinter);

$('custom').addEventListener('input', (e) => {
  const value = e.target.value.trim();
  $('custom-error').hidden = MWT.isSafeTemplate(value);
  if (MWT.isSafeTemplate(value)) chrome.storage.sync.set({ customTemplate: value });
});
