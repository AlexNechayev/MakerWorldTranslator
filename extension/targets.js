// Shared by the content script, the popup and the Node tests.
// Pure functions only: no DOM, no chrome.* calls.

(function (root) {
  const TARGETS = [
    {
      id: 'orcaslicer',
      label: 'OrcaSlicer',
      kind: 'protocol',
      // Orca is a Bambu Studio fork and understands MakerWorld's own payload
      // (signed URL + "&name="), so pass it through untouched.
      template: 'orcaslicer://open?file={payload}',
      note: 'Opens the full project (plates, colors, settings).',
    },
    {
      id: 'cura',
      label: 'UltiMaker Cura',
      kind: 'protocol',
      template: 'cura://open?file={url}',
      note: 'Might work: Cura 5.x may not read Bambu project files.',
    },
    {
      id: 'download',
      label: 'Download the 3MF',
      kind: 'download',
      note: 'Saves the file. Open it in PrusaSlicer or any other slicer.',
    },
    {
      id: 'custom',
      label: 'Custom link',
      kind: 'protocol',
      note: 'Placeholders: {url} {name} {payload} {rawurl}',
    },
    {
      id: 'bambustudio',
      label: 'Bambu Studio (do nothing)',
      kind: 'passthrough',
      note: 'MakerWorld behaves as usual.',
    },
  ];

  const DEFAULTS = {
    target: 'orcaslicer',
    customTemplate: 'myslicer://open?file={url}',
    relabel: true,
    showIcon: true,
    // OrcaSlicer printer to open models with; '' keeps MakerWorld's Bambu printer.
    printer: '',
    // Last printer name typed in the popup, kept while the Bambu printer is chosen.
    printerName: '',
  };

  // The printer rewrite produces an OrcaSlicer/Bambu project file, so it only
  // makes sense when the file goes to OrcaSlicer or to disk.
  function supportsPrinterSwitch(target) {
    return target.id === 'orcaslicer' || target.kind === 'download';
  }

  function getTarget(id) {
    return TARGETS.find((t) => t.id === id) || TARGETS.find((t) => t.id === DEFAULTS.target);
  }

  // MakerWorld fires one of:
  //   bambustudio://open?file=<enc>        (Windows / Linux)
  //   bambustudioopen://<enc>              (macOS / iOS)
  // where <enc> = encodeURIComponent(signedUrl + "&name=" + sanitizedName).
  function parseBambuLink(href) {
    if (typeof href !== 'string') return null;
    let payload = null;
    let m = href.match(/^bambustudio:\/\/open\/?\?(?:[^#]*&)?file=([^&#]*)/i);
    if (m) payload = m[1];
    else if ((m = href.match(/^bambustudioopen:\/\/([^#]*)$/i))) payload = m[1];
    if (!payload) return null;

    let decoded;
    try {
      decoded = decodeURIComponent(payload);
    } catch {
      return null;
    }

    let url = decoded;
    let name = '';
    const nm = decoded.match(/&name=([^&]*)$/);
    if (nm) {
      url = decoded.slice(0, nm.index);
      name = nm[1];
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;

    return { payload, url, name };
  }

  function buildLaunchUrl(target, link, customTemplate) {
    const template = target.id === 'custom' ? customTemplate : target.template;
    if (!template) return null;
    // One pass, so values that happen to contain "{name}" are left alone.
    return template.replace(/\{(payload|url|rawurl|name)\}/g, (_, key) => {
      switch (key) {
        case 'payload': return link.payload;
        case 'url': return encodeURIComponent(link.url);
        case 'rawurl': return link.url;
        case 'name': return encodeURIComponent(link.name);
      }
    });
  }

  function downloadFilename(link) {
    let ext = '.3mf';
    try {
      const m = new URL(link.url).pathname.match(/\.(3mf|stl|step|stp|obj)$/i);
      if (m) ext = '.' + m[1].toLowerCase();
    } catch {}
    let base = (link.name || 'makerworld-model').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
    if (!base) base = 'makerworld-model';
    if (base.toLowerCase().endsWith(ext)) base = base.slice(0, -ext.length);
    return base.slice(0, 150) + ext;
  }

  // A template is only usable if it is a custom scheme (not http/javascript/etc).
  function isSafeTemplate(template) {
    const m = typeof template === 'string' && template.match(/^([a-z][a-z0-9+.-]*):/i);
    if (!m) return false;
    return !['http', 'https', 'javascript', 'data', 'file', 'blob', 'about', 'chrome', 'vbscript']
      .includes(m[1].toLowerCase());
  }

  const api = { TARGETS, DEFAULTS, getTarget, supportsPrinterSwitch, parseBambuLink, buildLaunchUrl, downloadFilename, isSafeTemplate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MWT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
