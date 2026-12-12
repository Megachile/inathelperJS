# iNaturalist Metadata Tool

A browser extension that adds configurable keyboard shortcuts, custom action buttons, and bulk-operation workflows to [iNaturalist](https://www.inaturalist.org/). Built for power users — identifiers, reviewers, project curators, and anyone who finds themselves repeating the same handful of clicks dozens of times a day.

This is an **evolving tool** built by and for people who actually use iNat heavily. The feature set has grown out of years of "I wish iNat could just..." moments. If you're reading this README, please [open an issue](https://github.com/Megachile/inathelperJS/issues) with whatever you wish it did differently, what's broken for you, or what's confusing — that's how it gets better.

## What it does

Once installed and configured, the extension lets you:

- **Bind any iNat action to a keyboard shortcut or button** — annotations, observation fields, taxon IDs, comments, project additions, quality metrics, follows, "mark reviewed", copying field values between observations, adding to personal lists, and tagging.
- **Run bulk actions** across many observations at once, with a single up-front prompt for any user-supplied values (e.g., "tag all 80 of these with X").
- **Compare Identify and Explore thumbnails** with notes, dates, observers, places, positional accuracy, observation fields, annotations and media counts. In Options, choose a configuration set and expand **Grid info on Identify and Explore**. For each field, choose **Icon** or **Short text** on the photo, or **Full details** below it. Taxon observation fields show scientific names. All fields start off.
- **Build complex Identify-page URLs** through the included Advanced Filter URL Generator — quality grade, taxon categories, geographic filters, place IDs, and more.

Configuration lives on the options page. Multiple "configuration sets" let you swap entire button layouts depending on what kind of work you're doing.

### Apply several buttons to one observation

On an individual observation page, choose **Select multiple** or Shift-click the first action. Click buttons to select or deselect them. Press **Enter** or click **Apply** to run them in selection order. **Esc** cancels before submission. Normal clicks outside selection mode still run immediately. If refresh is enabled, the page refreshes once after all actions succeed.

### Bulk actions on Explore

Open **Explore** and choose **Enable Bulk Action Mode** (Alt+M). Click observations in the grid, list, or map sidebar. Shift-click selects a range. **Select All** includes only results loaded in the active view, including those scrolled out of sight. Click a configured action button to open the confirmation dialog with that action selected, or use **Choose an action**. Clicking an action before enabling bulk mode starts selection. Ctrl/Cmd-click preserves normal link behavior.

### Compare observations on Identify and Explore

In **Grid info on Identify and Explore**, use **Simple** to choose what appears. In **Advanced**, search for an observation field by name or #ID to limit the display to that field. Add more fields as needed. Removing the last filter restores all observation fields.

For example, add a host plant field and choose it under **Color matching observations by**. Repeated host values get the same number and color on this page. The numbers can change when you page through results. Dates match by observed day, and places match by the displayed place name.

In bulk mode, **Select by value** lists the available values and counts, including missing values. Replace the selection, add matches, or keep only matches within the current selection. To narrow a host group to one observer, select the host first, then match on Observer with **Keep matching selected observations**. Choosing an action is a separate step.

To reuse a setup, open the destination set, choose a source in **Copy from another set**, and confirm **Copy grid info**. This copies display modes, field filters and the color choice. Both sets keep their own buttons and shortcuts.


## Installation

- **Chrome / Edge / Brave:** [Chrome Web Store](https://chromewebstore.google.com/detail/inaturalist-metadata-tool/kgnajdmgemhinploocjifefdcbomdfph)
- **Firefox:** [Firefox Add-ons (AMO)](https://addons.mozilla.org/en-US/firefox/addon/inaturalist-metadata-tool/)

## Getting started

Click the extension's icon in your browser toolbar to open the **options page** — that's where you configure everything. (If the icon isn't visible, pin it from your browser's extensions menu first.)

On the options page you can:

- Define buttons and their actions
- Assign keyboard shortcuts and modifier keys
- Group buttons into configuration sets
- Toggle bulk-action behavior, prompt-at-runtime values, etc.

The page has inline guidance for each action type. Once configured, your buttons and shortcuts will be live on iNat observation and identify pages.

## Contributing & feedback

This extension is genuinely under active development and welcomes feedback from anyone who uses it.

- **Bug reports and feature requests:** [open an issue](https://github.com/Megachile/inathelperJS/issues) — even half-formed thoughts ("this seems weird?", "what if it could do X?") are useful.
- **Pull requests:** welcome. Run `npm test` before submitting (480 tests; see [TEST_README.md](TEST_README.md)).

### Local development

To work on the extension from a clone:

- **Chrome/Edge/Brave:** `chrome://extensions` → enable Developer mode → **Load unpacked** → select the repo folder.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `manifest.json` (resets on browser restart).

## License

[MIT](LICENSE).
