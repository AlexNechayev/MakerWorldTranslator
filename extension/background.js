// Downloads need chrome.downloads, which content scripts can't use.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'download' || sender.id !== chrome.runtime.id || !sender.tab) return;

  let url;
  try {
    url = new URL(msg.url);
  } catch {
    sendResponse({ ok: false, error: 'bad URL' });
    return;
  }
  if (url.protocol !== 'https:') {
    sendResponse({ ok: false, error: 'only https downloads are allowed' });
    return;
  }

  chrome.downloads.download(
    { url: url.href, filename: msg.filename, conflictAction: 'uniquify' },
    () => {
      const err = chrome.runtime.lastError;
      sendResponse(err ? { ok: false, error: err.message } : { ok: true });
    }
  );
  return true; // keep sendResponse alive for the async callback
});
