// Runs on MakerWorld. MakerWorld opens Bambu Studio by creating a hidden
// <a href="bambustudio://..."> (or bambustudioopen:// on macOS), calling
// .click() on it and removing it. That click is a real DOM event, so a
// capture-phase listener on window sees it first and can cancel it.

(() => {
  const MWT = globalThis.MWT;
  const BAMBU_SCHEME = /^bambustudio(open)?:\/\//i;
  let settings = { ...MWT.DEFAULTS };

  chrome.storage.sync.get(MWT.DEFAULTS, (s) => {
    settings = s;
    relabelAll();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
    relabelAll();
  });

  // ---- Intercept the launch -------------------------------------------------

  window.addEventListener(
    'click',
    (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!a) return;
      const href = a.getAttribute('href');
      if (!BAMBU_SCHEME.test(href)) return;

      const target = MWT.getTarget(settings.target);
      if (target.kind === 'passthrough') return;

      const link = MWT.parseBambuLink(href);
      if (!link) {
        toast("Couldn't read MakerWorld's link. Opening Bambu Studio as usual.", true);
        return;
      }

      e.preventDefault();
      e.stopImmediatePropagation();

      // "My printer": the 3MF is fetched and rewritten by the extension
      // (panel.html), because the slicer can't be told which printer to use.
      const printer = (settings.printer || '').trim();
      if (printer && MWT.supportsPrinterSwitch(target)) {
        showPanel({
          url: link.url,
          payload: target.id === 'orcaslicer' ? MWT.buildLaunchUrl(target, link) : '',
          name: link.name.replace(/_/g, ' '),
          filename: MWT.downloadFilename(link),
          printer,
          open: target.kind !== 'download',
          slicer: target.label,
        });
        return;
      }

      if (target.kind === 'download') {
        const filename = MWT.downloadFilename(link);
        chrome.runtime.sendMessage({ type: 'download', url: link.url, filename }, (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            toast('Download failed: ' + (res?.error || chrome.runtime.lastError?.message || 'unknown error'), true);
          } else {
            toast('Downloading ' + filename);
          }
        });
        return;
      }

      if (target.id === 'custom' && !MWT.isSafeTemplate(settings.customTemplate)) {
        toast('Your custom link must start with a slicer scheme like myslicer://. Fix it in the extension popup.', true);
        return;
      }

      const launchUrl = MWT.buildLaunchUrl(target, link, settings.customTemplate);
      launch(launchUrl);
      toast(`Sent to ${labelFor(target)}. If nothing opens, check that it's installed.`);
    },
    true
  );

  function launch(url) {
    // Same technique MakerWorld uses; our listener ignores non-Bambu schemes.
    const a = document.createElement('a');
    a.href = url;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function labelFor(target) {
    return target.id === 'custom' ? 'your slicer' : target.label;
  }

  // ---- Printer-switch panel -------------------------------------------------

  let panel = null;
  let panelJob = null;

  function showPanel(job) {
    closePanel();
    panelJob = job;
    panel = document.createElement('iframe');
    panel.src = chrome.runtime.getURL('panel.html') + '#' + encodeURIComponent(JSON.stringify(job));
    panel.title = 'MakerWorld Translator';
    panel.setAttribute('allowtransparency', 'true');
    Object.assign(panel.style, {
      position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)',
      width: 'min(460px, calc(100vw - 24px))', height: '92px', border: '0',
      zIndex: '2147483647', background: 'transparent', colorScheme: 'normal',
    });
    document.body.appendChild(panel);
  }

  function closePanel() {
    panel?.remove();
    panel = null;
    panelJob = null;
  }

  window.addEventListener('message', (e) => {
    if (!panel || e.source !== panel.contentWindow) return;
    if (e.origin !== new URL(chrome.runtime.getURL('')).origin) return;
    if (e.data?.mwt === 'close') closePanel();
    if (e.data?.mwt === 'fallback' && panelJob?.payload) {
      // The click in the panel also activates this page, so the launch is allowed.
      launch(panelJob.payload);
      closePanel();
    }
  });

  // ---- Relabel "Open in Bambu Studio" ---------------------------------------

  const relabeled = new Set(); // text nodes we changed; original kept in node.__mwtOriginal
  const SHORT_LABEL = /^(.{0,25})Bambu Studio(.{0,25})$/s;

  // { text, icon } for the current settings, or null to leave the page as is.
  function wantedLabel() {
    const t = MWT.getTarget(settings.target);
    if (!settings.relabel || t.kind === 'passthrough') return null;
    const icon = settings.showIcon ? MWT_ICONS.iconUrl(t.id) : null;
    if (t.kind === 'download') return { text: 'Download 3MF', icon };
    if (t.id === 'custom') return { text: 'slicer', icon };
    return { text: t.label, icon };
  }

  function relabelNode(node, label) {
    const original = node.__mwtOriginal ?? node.nodeValue;
    const m = original.trim().match(SHORT_LABEL);
    // Only short UI strings with something around the name ("Open in Bambu Studio"),
    // never a bare "Bambu Studio" or a sentence in a model description.
    if (!m || !(m[1] || m[2]) || node.parentElement?.closest('[contenteditable], textarea, input')) return;

    let next;
    if (!label) next = original;
    else if (label.text === 'Download 3MF' && /open in/i.test(original)) next = original.replace(/open in\s*Bambu Studio/i, label.text);
    else next = original.replace('Bambu Studio', label.text);

    if (node.nodeValue !== next) {
      node.__mwtOriginal = original;
      node.nodeValue = next;
    }
    if (next === original) {
      delete node.__mwtOriginal;
      relabeled.delete(node);
    } else {
      relabeled.add(node);
    }
    setIcon(node.parentElement, next !== original && label ? label.icon : null);
  }

  // The icon is a ::before (content.css) on the label's own element, fed by a
  // CSS variable. No elements are inserted, so React's markup stays intact;
  // the label <span> has no style prop of its own for React to overwrite.
  function setIcon(el, iconUrl) {
    if (!el) return;
    if (iconUrl) {
      el.setAttribute('data-mwt-icon', '');
      el.style.setProperty('--mwt-icon', `url("${iconUrl}")`);
    } else if (el.hasAttribute('data-mwt-icon')) {
      el.removeAttribute('data-mwt-icon');
      el.style.removeProperty('--mwt-icon');
      if (!el.getAttribute('style')) el.removeAttribute('style');
    }
  }

  function scan(root, label) {
    if (root.nodeType === Node.TEXT_NODE) {
      if (root.nodeValue.includes('Bambu Studio') || root.__mwtOriginal) relabelNode(root, label);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.includes('Bambu Studio') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    for (let n; (n = walker.nextNode()); ) relabelNode(n, label);
  }

  function relabelAll() {
    queue(observer.takeRecords()); // keep page changes that haven't been delivered yet
    const label = wantedLabel();
    withoutObserving(() => {
      for (const n of relabeled) {
        if (!n.isConnected) relabeled.delete(n);
        else relabelNode(n, label);
      }
      if (document.body) scan(document.body, label);
    });
  }

  // Our own edits must not reach the observer, or it would mistake them for
  // React re-rendering the label and forget the original text.
  function withoutObserving(fn) {
    observer.disconnect();
    try {
      fn();
    } finally {
      observe();
    }
  }

  let scheduled = false;
  const pending = new Set();
  const observer = new MutationObserver(queue);
  function queue(mutations) {
    for (const m of mutations) {
      if (m.type === 'characterData') {
        // React rewrote one of our nodes: forget the old original.
        if (m.target.__mwtOriginal && m.target.nodeValue !== m.target.__mwtOriginal) delete m.target.__mwtOriginal;
        pending.add(m.target);
      } else {
        m.addedNodes.forEach((n) => pending.add(n));
      }
    }
    // Run before the next paint (no flash of the old label). Not rAF: it
    // doesn't fire in background tabs.
    if (scheduled || !pending.size) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const label = wantedLabel();
      const nodes = [...pending];
      pending.clear();
      withoutObserving(() => {
        for (const n of nodes) if (n.isConnected) scan(n, label);
      });
    });
  }
  function observe() {
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  observe();
  document.addEventListener('DOMContentLoaded', relabelAll);

  // ---- Toast ----------------------------------------------------------------

  let toastEl;
  let toastTimer;
  function toast(text, isError) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('role', 'status');
      Object.assign(toastEl.style, {
        position: 'fixed', left: '50%', bottom: '24px', transform: 'translateX(-50%)',
        zIndex: '2147483647', maxWidth: '420px', padding: '10px 16px', borderRadius: '8px',
        font: '14px/1.4 system-ui, sans-serif', color: '#fff', boxShadow: '0 4px 16px rgba(0,0,0,.25)',
        transition: 'opacity .2s', pointerEvents: 'none',
      });
    }
    toastEl.textContent = text;
    toastEl.style.background = isError ? '#b42318' : '#1f2937';
    toastEl.style.opacity = '1';
    document.body.appendChild(toastEl);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.style.opacity = '0'), isError ? 6000 : 3500);
  }
})();
