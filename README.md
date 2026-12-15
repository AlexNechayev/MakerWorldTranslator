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

## Your own printer profile

MakerWorld's 3MF is a Bambu Studio project, so by default it opens with the designer's Bambu printer. In the popup you can choose **My OrcaSlicer printer** and type the name of one of your printers, exactly as OrcaSlicer's printer list shows it (for example `ZeroG Mercury One.1 KE`). This works with the OrcaSlicer and Download choices.

With a printer set, clicking the button works like this:

1. The extension downloads the 3MF itself (`panel.js`, in a small panel at the bottom of the page).
2. It changes the printer in `Metadata/project_settings.config` (`threemf.js`): `printer_settings_id` and the printer slot of `inherits_group` now name your printer, and the printer slot of `different_settings_to_system` gets a placeholder key. OrcaSlicer then takes every printer setting from your preset instead of from the file.
3. It saves the changed file to your Downloads folder.
4. You click **Open in OrcaSlicer** in the panel. Chrome only lets an extension open a downloaded file after a click, so this second click is needed.

Things to know:

- **The file opens in your default app for `.3mf` files**, whatever that is. Chrome has no way to pick the app. On a Mac, set it with Finder › Get Info › Open with › OrcaSlicer › Change All. Passing OrcaSlicer an `orcaslicer://open?file=file:///…` link instead was tried: OrcaSlicer reports the download as complete but never loads it.
- The process and filament settings still come from the MakerWorld project. Only the printer changes.
- If the name doesn't match a printer you have, OrcaSlicer can't find it and falls back to the printer settings stored in the file.
- OrcaSlicer may show your printer with a `*` (modified). It never reads the printer's connection settings (`print_host` and friends) from a project file, and then counts the missing values as a change. Your connection settings stay as they are.
- Everything else in the 3MF is copied byte for byte. `test/threemf.test.js` checks this with `unzip -t`.

**PrusaSlicer** refuses `prusaslicer://` downloads from any host except printables.com and thingiverse.com (`Downloader.cpp`), so a direct link can't work. Use **Download the 3MF**.

You still need to be logged in to MakerWorld. The extension only changes where the link goes.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Click the extension's toolbar icon to choose a slicer.

After an update, click the reload icon on the extension's card. Version 0.3 asks for two new permissions: opening downloaded files, and reading files from MakerWorld's file server (`*.bblmw.com`, to change the printer).

## Tests

```bash
node --test test/*.test.js
```

`test/harness.html` copies MakerWorld's launch code word for word and runs the real content script with stand-ins for the `chrome.*` APIs. Serve the repo root (`python3 -m http.server`) and open `/test/harness.html`.
