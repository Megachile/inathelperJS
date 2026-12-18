# Privacy Policy — iNaturalist Metadata Tool

**Effective date:** 2026-12-18

This is the privacy policy for the **iNaturalist Metadata Tool** browser extension (the "Extension"). It's deliberately short because the Extension is built so that there is very little to disclose.

## Plain summary

Your settings and action history stay in your browser. The Extension sends your observation actions directly to iNaturalist using your signed-in account. The maintainer does not receive your token, settings, or observation history.

## What data the Extension touches

**Stored on your device only (via `browser.storage.local`):**
- Your button configurations, keyboard shortcuts, configuration sets, personal-list selections, and similar settings you create on the Extension's options page.
- Your bulk action and undo records, the last iNaturalist Network site you used, and a cached copy of your iNaturalist API token.
- The latest slow bulk startup report, if one occurs. It includes recent API request counts in this tab, the outcome of a public API connectivity check when applicable, timing, page type, batch size, whether actions are taxon IDs only, extension version, tab visibility, browser connectivity and diagnostic events such as HTTP status codes and retry delays. It excludes observation IDs, URLs, credentials and request or response contents. Delete it in Options under Report an Issue. Sharing is manual.

Uninstalling the Extension or clearing its storage removes this local data.

**Sent to iNaturalist, using your own credentials:**
- On supported iNaturalist observation pages, the Extension reads the API token that iNaturalist includes for your signed-in session. It uses that token to authorize requests to `api.inaturalist.org` on your behalf.
- Entering an observation field by numeric ID also looks up the field definition on `www.inaturalist.org`.
- The maintainer has no server and never sees these requests, your token, or their responses.

**The "Report an Issue" form (optional):**
- When you fill out the form on the options page and click submit, the Extension opens a new browser tab with a **pre-filled GitHub issue URL**. You then review and submit (or not) on GitHub's own page.
- The Extension does not POST anything itself. If you do submit the issue, the act of submitting and your association with that issue is handled entirely by GitHub under your own account and GitHub's privacy policy.

**Diagnostic connectivity check:**
- If the initial observation request is still waiting for a response after 30 seconds, the Extension can make one public read from the iNaturalist API to check its availability. This request omits credentials, cookies, the referring URL and your observation IDs. It does not transmit the diagnostic report.

**Map tiles:** The URL generator loads map images from CARTO. Like other image requests, these include your IP address and the coordinates of the requested map tiles.

## What the Extension does NOT do

- No analytics, telemetry, or usage tracking.
- No remote configuration, no remote scripts, no advertising, no payment systems.
- No server operated by the maintainer.

## Permissions, briefly

- `storage` saves settings, personal lists, action history, and the cached API token locally.
- Host permissions allow extension pages to call `api.inaturalist.org` for lookups and API actions, and `www.inaturalist.org` for observation-field definitions.
- The browser loads the Identify tools on matching observation pages on supported iNaturalist Network sites. Upload pages are excluded.

## Your control

- Open the Extension's options page to view or edit any stored configuration.
- Use your browser's extension storage tools (or the Extension's import/export feature) to back up or wipe your configuration.
- Uninstalling the Extension removes all of its stored data from your browser.
- Disable the Extension in your browser to stop it from running.

## Contact

Open an issue at https://github.com/Megachile/inathelperJS/issues, or use the in-extension "Report an Issue" form on the options page.

## Changes to this policy

If this policy ever materially changes, the updated version will appear in this same file at https://github.com/Megachile/inathelperJS/blob/main/PRIVACY.md with a new effective date at the top, and will be referenced in the CHANGELOG.

## Source

This policy lives in the project repository at https://github.com/Megachile/inathelperJS/blob/main/PRIVACY.md and is version-controlled along with the Extension's code.
