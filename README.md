# MakerWorld Translator

A Chrome extension that makes MakerWorld's **Open in Bambu Studio** button open another slicer instead.

## How it works

MakerWorld never talks to Bambu Studio. It creates a hidden link and clicks it:

- Windows / Linux: `bambustudio://open?file=<encoded>`
- macOS: `bambustudioopen://<encoded>`

`<encoded>` is `encodeURIComponent(signedDownloadUrl + "&name=" + modelName)`.

The extension listens for that click in the capture phase and cancels it. It then fires the chosen slicer's link with the same download URL:

| Choice | What it sends | Notes |
|---|---|---|
| OrcaSlicer (default) | `orcaslicer://open?file=<same payload>` | OrcaSlicer is a Bambu Studio fork and accepts MakerWorld links as is. |
| UltiMaker Cura | `cura://open?file=<url>` | Might work. Cura's `cura://` handler takes any URL, but it may not read Bambu's project 3MF. |
| Download the 3MF | – | Saves the file. Use this for PrusaSlicer. |
| Custom link | your template | Placeholders: `{url}` (encoded URL), `{name}`, `{payload}` (MakerWorld's original), `{rawurl}`. |
| Bambu Studio | – | Turns the extension off. |

The button is also renamed ("Open in OrcaSlicer") and gets the slicer's logo. Both can be turned off in the popup. The logo is drawn with a CSS `::before` on the label (`content.css`), so nothing is inserted into MakerWorld's React markup. The OrcaSlicer and Cura logos come from those projects' repositories (see `extension/icons.js`) and belong to them.

**PrusaSlicer** refuses `prusaslicer://` downloads from any host except printables.com and thingiverse.com (`Downloader.cpp`), so a direct link can't work. Use **Download the 3MF**.

You still need to be logged in to MakerWorld. The extension only changes where the link goes.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Click the extension's toolbar icon to choose a slicer.

## Tests

```bash
node --test test/*.test.js
```

`test/harness.html` copies MakerWorld's launch code word for word and runs the real content script with stand-ins for the `chrome.*` APIs. Serve the repo root (`python3 -m http.server`) and open `/test/harness.html`.
