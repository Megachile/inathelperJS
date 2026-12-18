# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.6.4] - 2026-12-18

### Changed
- Slow bulk startup reports now track recent API activity, connectivity changes and the outcome of the initial read. A single public API check compares response times when the batch is still waiting for headers after 30 seconds (#84).

## [3.6.3] - 2026-12-17

### Added
- A bulk run that stays on Fetching observation data for 30 seconds now offers a local diagnostic report in the progress window and Options (#84).

### Fixed
- Bulk only is available on both Identify and Explore. The saved preference also hides the action panel on individual observations. Change it under Advanced Settings > Button Layout > Hide action panel by default, or press Shift+B for a temporary override.

## [3.6.2] - 2026-12-16

### Changed
- Select multiple now appears as a small icon that expands on hover or keyboard focus. Disable it and Shift-click action selection under Advanced Settings > Button Layout (#82).
- Shift+B temporarily shows or hides the action panel in the current tab. Use Bulk only to save your preference on Identify.
- Exit Bulk Mode replaces Disable Bulk Mode on Identify and Explore (#83).

### Fixed
- Dynamic sizing now applies to Explore and individual observation pages as well as Identify (#85).
- Action buttons show the name tooltip only when the label is clipped. Shortcut hints remain available (#86).

## [3.6.1] - 2026-12-13

### Added
- Toggle Bulk only beside Safe Mode in the Identify bulk controls, with Shift+B or under Advanced Settings > Bulk Action Settings. The preference survives reloads and keeps bulk actions and shortcuts available (#81).

### Fixed
- The expanded bulk action menu stays above individual action buttons when they overlap (#81).
- Identify uses more compact controls on smaller desktop windows. The Select multiple label wraps within narrow button stacks. Custom button heights and touch sizing still apply. Turn off Dynamic sizing in the gear menu or under Advanced Settings > Button Layout to keep standard sizes (#81).
- Opening an observation on Identify hides the bulk controls, including CSV Loader, until the observation closes (#81).

## [3.6.0] - 2026-12-12

### Added
- Explore now supports configured action buttons and bulk selection in the grid, list and map sidebar. The grid also uses your Identify grid info settings, matching colors and Select by value (#79).
- Use Select multiple or Shift-click to queue buttons on Identify, Explore and individual observations. Enter applies them in selection order and Esc clears pending buttons (#80).

### Fixed
- Bulk results distinguish repeated actions. Undo excludes failed and skipped actions and restores the original tag list once.
- Field prompts finish before writes begin. Canceling a prompt leaves the batch untouched. Safe Mode checks and the selected observations stay consistent through confirmation.
- Parallel updates to personal lists in the same tab no longer drop observations.

## [3.5.1] - 2026-12-12

### Fixed
- Short text now stacks at the bottom left of Identify thumbnails, leaving Mark as Reviewed clickable after switching display modes (#78).

## [3.5.0] - 2026-12-11

### Added
- Grid info on Identify (#73). Choose icons, short text or full details per field and configuration set. Existing sets start with all fields off.
- Filter observation fields, color matching values, and use Select by value in bulk mode to build a selection on the current page.

### Changed
- Options groups button and grid configuration together. Copy grid settings between sets without changing buttons or shortcuts.

## [3.4.5] - 2026-12-06

### Changed
- Reduced browser API permissions to local storage. Extension pages request network access to the iNaturalist API and the observation-field lookup on the main site. Identify still runs on observation pages across the supported iNaturalist Network sites.
- Updated the privacy policy to describe how the extension uses the signed-in page’s API token.

## [3.4.4] - 2026-12-06

### Changed
- On Identify, **Choose an action…** opens the bulk action picker. It shows the active configuration set and lets you switch sets while keeping your observations selected. If every set is empty or has only hidden or disabled buttons, you can open extension options directly from the picker (#77).

### Fixed
- Creating a Personal List could display two identical rows for one saved list (#77).

## [3.4.3] - 2026-12-03

### Added
- Set minimum and maximum action button heights under **Advanced Settings → Button Layout**. On touchscreens, buttons default to a 44 px minimum, and the move, resize, and layout controls are visible without hovering (#75).
- **Restore default widths and heights** clears button size settings and manual stack resizing. It preserves the stack position and orientation and is disabled when the sizes are already at their defaults.

### Fixed
- Switching a narrowed stack back to vertical mode keeps every action reachable. Tall stacks scroll beneath the move handle, and previously off-screen stacks return to the viewport.
- When a set has no visible action buttons, a placeholder opens the layout controls so you can switch to another set.
- The configuration page now shows a **Switch set** dropdown beside its empty-set message. If there is only one set, **Add a button** takes you to the button editor.

## [3.4.2] - 2026-09-13

### Fixed
- Safe Mode now skips only observation fields with existing values, allowing other fields and actions on the same observation to run. Preview, results, and undo records reflect partial skips (#69).
- Empty action lists now explain how to switch configuration sets or create actions through the extension, without also showing "No action selected" (#70).
- Older configuration exports containing unused `{ "type": "" }` action rows can be imported again. Empty placeholders are removed while real actions remain validated (#71).

## [3.4.1] - 2026-09-03

### Changed
- Moved the Bulk Action Records retention explanation into an accessible info tooltip beside the modal title, keeping the record list compact while preserving the warning on hover and keyboard focus.

### Fixed
- **Imported configurations are validated before they reach a dialog or browser storage** (#62) — the import path previously trusted parsed JSON and could save malformed sets, buttons, actions, shortcuts, ordering metadata, or custom lists that the normal configuration form would reject. Imports now receive the same action-specific validation as manually created buttons, reject unknown action types and malformed nested data with an exact path to the problem, and catch duplicate set names, button names/IDs/shortcuts, and list names/IDs. Pre-3.4.0 Agree actions are safely normalized to their historical Community ID behavior.
- **The URL builder's dead-code guard now covers restored field types** (#63) — add-field buttons, saved fields, ID-filter generation, and autocomplete lookups now share one field registry. Restored field types are checked at runtime, autocomplete functions use direct references instead of invisible `window[...]` dispatch, and the structural tests verify every registered button and lookup. This closes the blind spot that once allowed the live Place lookup to be deleted as apparently unused.
- **Firefox no longer shows a false over-quota storage warning** (#68, reported by @Suntooth) — Firefox does not expose a fixed `storage.local` quota, but the options page substituted a made-up 5 MB limit and could therefore report values such as “139%” even while storage was healthy. It now labels Firefox's limit as browser-managed and breaks usage down into button configurations, custom lists, bulk-action history, the iNaturalist sign-in session, and remaining preferences. Counts for sets, buttons, lists, saved observations and undo records make unusually large categories easier to understand. The Bulk Action Records dialog now also explains the existing oldest-first 9 MB retention policy and lets users delete one record or clear all records, with confirmation that deleting history does not reverse any actions.

## [3.4.0] - 2026-08-01

### Added
- **The URL builder now covers iNaturalist's entire observation search API** — 44 filters that the API supports but no UI exposed. Under **Toggles**: Endemic, Out of Range, Expected Nearby, Taxon Is Active, Observation Licensed, Verifiable, Project Curator ID, ID Please, and all eight Data Quality Assessment vote filters (wild, evidence, date, location, accurate, recent, single subject, and "community ID cannot be improved"). Under **Additional Parameters**, grouped by topic: exact taxon rank, taxon name, IUCN status, conservation status code and authority, observation license, obscuration, hour of day, day and year for both observed and added dates, exact observed/added dates, updated-since, unobserved-by-user (the "lifers" filter), annotation author, user login, viewer, observation ID above/below/excluded, site, accuracy-below-or-unknown, accuracy experiment, observation field datatype, locale, and preferred place. Everything sits inside the existing collapsed sections, so the default view is unchanged.
- **ID Agreement filter** in the URL builder — Most Agree, Some Agree or Most Disagree, describing how an observation's identifications relate to its displayed taxon. Combined with Needs ID and a Rank (High) of Species, this reliably finds observations whose community ID is coarser than the ID on the thumbnail.
- **Annotation "or Unknown" option** in the URL builder — widens an annotation filter to also match observations that have no annotation at all for that field.
- **The Agree action can now agree with the displayed ID** (#67, reported by @rcavasin) — previously it always agreed with the **community ID**, which on Needs ID observations is frequently a coarser taxon than the one shown on the observation thumbnail. Anyone expecting it to behave like iNaturalist's own agree button was quietly adding higher-level IDs. The action now offers an explicit choice between Community ID and Displayed ID, with an explanation of the difference on the options page. Existing buttons are unaffected and keep agreeing with the community ID.

### Changed
- **"Close and Refresh" now waits for iNaturalist to actually catch up** (#64, reported on the forum) — the button reloaded immediately, before iNaturalist had finished propagating the bulk edits to the search index that repopulates the observations grid. The page came back showing the same data, which is indistinguishable from the button doing nothing; the automatic post-action refresh had a deliberate 2 second wait and didn't have the problem. Rather than give the button the same fixed delay, both paths now wait for the grid itself: iNaturalist's search index lags its own writes by a variable amount, and on a 50-observation batch rows kept dropping out of the filter anywhere from 0.6 to 8.8 seconds after the edits landed, so no fixed wait is right for everyone. The extension now polls the page's own filter for the observations it just touched and reloads once the count stops moving — or immediately, confirmed once, when nothing you edited still matches. The button shows a "Refreshing…" state with progress while it waits, there's a 15 second cap, and pages with no filter to watch fall back to a flat wait. Both paths read the same shared code so they can't drift apart again.

### Fixed
- **Importing into a fresh install no longer leaves an empty "Default Set" behind** (#66) — a new installation creates an empty starter set, and importing a configuration file left that placeholder sitting alongside the imported sets. It is now removed once real sets arrive. A set you actually merged your import into is kept.
- **Importing a file with no lists no longer asks you to approve importing them** (#66) — an export containing zero custom lists still opened the list-import approval dialog with nothing in it. The same applies to files with no configuration sets or buttons, and a file with nothing in it at all now says so plainly instead of reporting an invalid format.
- **Radio buttons on the options page were spread across the row** — the Follow, Reviewed and new Agree options were being stretched by a rule intended for text inputs, which pushed each button away from its own label. They now sit tight against their labels, and the group keeps clear of the red Remove Action button so a low click no longer risks deleting the action.
- **URL builder toggle labels no longer knock their buttons out of alignment** — the Any/Yes/No buttons now line up vertically down the list regardless of label length.

## [3.3.9] - 2026-07-28

### Fixed
- **Observation Field and Add to Project suggestions now populate reliably** (reported by @nyenyedzi) — their shared autocomplete still selected results on `click`, even though its blur handler can hide the dropdown before a slow click finishes. The earlier pre-blur fix covered only the separate Taxon ID autocomplete. Generic suggestions now select on `mousedown` with `preventDefault`, fixing Observation Field, Add to Project, both sides of Copy Observation Field, and the URL builder autocompletes that use the same helper.

## [3.3.8] - 2026-07-26

### Added
- **Annotation disagreements are now visible** (#59, requested by @rcavasin) — when a button's annotation action can't be applied because a conflicting annotation is already there and isn't yours to replace, iNaturalist only records your click as a *downvote* of the existing annotation; the annotation you configured is never added. That used to flash the button green like any success, which is invisible if you're annotating by keyboard shortcut with the Info tab open. The button now flashes **amber** and a warning names both values ("wanted Larva, downvoted existing Adult"). Bulk actions get a matching "Recorded as a downvote only" section in the results modal, listing each affected observation, and those results no longer inflate the green success count. Deliberate downvotes (the "Downvote (disagree with)" checkbox) are unaffected and still report as plain successes.
- **Observation fields can be selected by ID** (#60, reported by @ariellopezpics) — the Field ID box is no longer read-only. Type an ID and the field name fills in automatically, as an escape hatch for fields the name search can't reach. Also wired into both ends of the Copy Observation Field action.
- **The bulk action controls can be moved and hidden** (#61, reported by @bradbarnd) — hover the bulk cluster for a `☰` grip, drag it anywhere, and it snaps to the nearest corner and remembers where you put it. Shift+V (or the new "Hide the bulk action controls" checkbox under Bulk Action Settings) now hides the whole cluster and the preference persists across reloads.

### Fixed
- **Observation field search missed exact matches** (#60) — searching `date` never offered the field actually called "Date" (ID 108), because the API ranks by usage and only the top 10 results were requested, putting the exact match around 30th. The search now fetches a wider set and promotes exact and prefix matches to the top.
- **The bulk action controls covered the iNaturalist logo** (#61) — they were anchored to the corner opposite the main buttons, so the default bottom-right button position pushed them to the top left, over the logo used to navigate away from the Identify page. They now have their own position, defaulting to the bottom left, and Alt+N rotates both clusters together while keeping their relative arrangement.
- **Undoing a bulk annotation did nothing** — the undo record never captured the identifier of the annotation it created, so every annotation undo failed with "Annotation UUID not found" and silently changed nothing.
- **Undoing a replaced annotation discarded the original value** — setting an annotation that already had a different value replaces it, so undo deleted the new annotation and left the observation with none at all instead of restoring what was there before. The previous value is now recorded and restored.
- **Undoing could remove a vote you had cast yourself** — where the action resulted in a vote rather than a new annotation, undo withdrew that vote unconditionally, including when you had already voted before running the bulk action. Undo now restores the vote's original direction, only withdraws votes the action itself created, and leaves votes alone if it can't confirm which is which.
- **Custom button order could be saved with invalid entries** — `saveButtonOrder` existed twice in `content.js` and the surviving copy had lost the earlier one's safeguards, so it searched the whole page instead of the button container and wrote `undefined` into the saved order for any button lacking an identifier.
- **Manually entered field IDs can no longer be saved unconfirmed** — a typed ID that hasn't resolved (or that failed to resolve) is now rejected on save, instead of being stored alongside a stale field name and datatype from the previously selected field. Editing either the ID or the name invalidates the pairing until it resolves again, and choosing a field by name cancels any ID lookup still in flight.

### Changed
- Removed 49 unreferenced functions (~1,100 lines) left behind by superseded implementations, including a complete duplicate of the bulk results reporting path that nothing called — a fix applied there would have silently rendered nowhere. Also de-duplicated `saveButtonOrder`, `getQualityMetricName` and `showUndoRecordsModal`, and dropped an unused parameter from `createUndoRecordsModal`. A new test fails the build if unreferenced functions or duplicate declarations reappear.
- Softened the bulk panel's white background and hard black border, which was invisible over the page header at the old top-left position but obtrusive against the observation grid at the new one.

## [3.3.6] - 2026-06-30

### Fixed
- **The taxon autocomplete `↗` link was dead** (residual from #56, reported by @bazwal on Firefox/Linux) — after v3.3.5 moved suggestion *selection* to `mousedown`, the `↗` "open taxon page" link still relied on an `<a>` element, which only activates on `click`. Since `click` fires after the input blurs, the ~200 ms blur teardown could remove the link before the click landed, so clicking `↗` just closed the dropdown and did nothing. The link is now a `<span>` opened programmatically via `window.open` inside the `mousedown` handler (which fires before blur), so both selecting a taxon and opening its page are now timing-independent.
- **Taxa with no photo showed a broken-image icon** — the suggestion thumbnail fell back to a `placeholder.jpg` that isn't bundled with the extension. No-photo taxa (and images that fail to load) now show a neutral gray placeholder rectangle sized to match the thumbnail, so row height and text alignment stay consistent whether or not a photo is present.

## [3.3.5] - 2026-06-29

### Fixed
- **"Enable Bulk Action Mode" button went off-screen when cycling button positions** (#56, reported by @rcavasin on Firefox) — the button was only visible when the main buttons sat at the default bottom-right corner and disappeared at every other Alt+N position. When the `#bulk-ui-wrapper` was introduced to hold all bulk UI, the `#enable-bulk-mode-button` CSS kept its own stale `position: fixed` (with no offsets), so a child `position: fixed` element anchored to the viewport instead of following its wrapper. Removed the rule so the button flows normally inside the fixed wrapper and follows it to whichever corner it moves to.
- **Clicking a taxon autocomplete suggestion could fail to register** — the suggestion list is hidden ~200 ms after the input blurs, and the selection ran on `click`, which fires after blur; in some cases the list was torn down before the click landed. Selection now runs on `mousedown` with `preventDefault`, which fires before blur and keeps the input focused, so picking a suggestion is reliable. The suggestion markup was also simplified (common name shown inline, with the taxon page moved to a small `↗` link).

### Note
- #56 also includes a possible Mac-only Ctrl/Cmd+click report; that part is deferred pending confirmation from the reporter, so no behavior change there yet.

## [3.3.3] - 2026-06-06

### Added
- **iNaturalist Network multi-node support** (#51) — buttons and shortcuts now work on every iNaturalist Network site (iNaturalist Australia / `inaturalist.ala.org.au`, `mexico.inaturalist.org`, `naturalista.uy`, `argentinat.org`, `biodiversity4all.org`, and the rest), not just `www.inaturalist.org`. The Network shares one account system and one API (`api.inaturalist.org`) with a page-scraped JWT, so the changes were just injecting on each node's host and building user-facing links against whichever node you're on (`getINatSiteBase` / `getIdentifyPageUrl`). The content script records the current node so the URL builder defaults to it too, falling back to global iNaturalist.
- **"All places" toggle in the URL builder** — Network sites apply a default regional place when no `place_id` is in the URL; the toggle adds `place_id=any` so a query stays global regardless of which node it opens on (ignored when you've added a specific Place filter).

### Fixed
- **Editing an "Add Taxon ID" button wiped the taxon** (#52) — opening a saved Add Taxon ID action and clicking "Update Configuration" failed validation ("Please select a valid taxon…") until the taxon was re-picked. `populateActionInputs` restored the visible name and the hidden id input but not `dataset.taxonId`, which is the only place `extractFormData` reads the id from (and, unlike the observation-field taxon case, it has no fallback). The id is now restored on load.
- **URL builder Location Accuracy labels were dead clicks** (#53) — the label text pointed at non-existent element ids, so only the radio circles responded. The radios are now correctly labeled Any/True/False, and the "Accuracy Above/Below (m)" labels are attached to their number inputs.
- **URL builder Geoprivacy filters couldn't be cleared** (#53) — Geoprivacy and Taxon Geoprivacy were radio groups with no "Any" option, so once a value was picked there was no way back to "no filter". Both now default to "Any" and the param is omitted when set to Any.

## [3.3.2] - 2026-05-30

### Fixed
- Editing a configuration with multiple actions could blank out a "Mark as Reviewed/Unreviewed" (or "Follow/Unfollow") selection, and then "Update Configuration" failed with `Cannot read properties of null (reading 'value')`. The follow/reviewed radio buttons used hardcoded `name`/`id` attributes, so every action's radios shared one document-wide radio group and cleared each other. Each action now gets a unique radio-group name/id, and the save reads are null-guarded with a sensible default. (#50)
- macOS: Alt(Option)-based keyboard shortcuts (e.g. Alt+N to rotate buttons) did nothing, because Option turns the keystroke into a special character so `event.key` was no longer the letter. Shortcuts now fall back to `event.code` (physical key) when Alt is held. (#49)
- Mojibake on the options page: the expand/collapse arrows on existing configuration items (and a few other glyphs) rendered as `â–¼` because `options.html` had no `<meta charset>`, so the browser decoded `options.js` as Windows-1252 instead of UTF-8. Added `<meta charset="UTF-8">`.

### Added
- `browser_specific_settings.gecko_android` so the extension can be installed on Firefox for Android. (#47)

## [3.3.1] - 2026-05-28

First post-launch user-reported fix: the Add to/Remove from Project action couldn't find some projects by name, and the Project ID field was visible but unusable.

### Fixed
- **Project dropdown surfaces common-word projects** (#48) — `lookupProject` now queries iNaturalist's relevance-ranked `/projects/autocomplete` endpoint instead of the general `/projects` search sorted by `observation_count` (which came back `null`, so the sort was meaningless and buried matches past `per_page`). The reported case — typing "blue" to find the project [Blue!](https://www.inaturalist.org/projects/blue) — now works.

### Added
- **Manual project ID entry** (#48) — the Project ID field in the Add to/Remove from Project action is no longer read-only. Typing an ID looks it up via the new `lookupProjectById` helper and auto-fills the project name (with inline success/error feedback), as an escape hatch for any project the dropdown still can't surface.

## [3.3.0] - 2026-05-23

Performance + new annotation downvote action. Bulk actions on 200 observations went from ~4-5 minutes to ~33 seconds — roughly 8× faster — by parallelizing the validation, prevention, and per-obs action loops, switching the pre-action prefetch to the v2 search endpoint with selective fields, and eliminating waste in the post-action settle phase.

### Added
- **Downvote existing annotation action** (#43, #44) — new checkbox on the annotation action panel lets a button downvote (disagree with) the matching existing annotation instead of attempting to add a new one. Useful for cleanup workflows like disagreeing with incorrect Life Stage tags across many observations. `disagreeWithAnnotation()` is a new function in `content.js`; `removeAnnotationVote` is a new undo case in `shared_api.js`. No matching annotation is treated as no-op success (mirrors the addToProject pattern). Action description previews show "Downvote annotation" when configured.
- **`safeFetch` helper** in `shared_api.js` — wraps `fetch` with 429 retry + Retry-After honoring + transient-network retry, returns the Response object as-is so callers can keep their own non-OK handling. Used by every bulk-hot-path write handler (addObservationField, addComment, addTag, addTaxonId, handleQualityMetricAPI, markObservationReviewed, performProjectAction, disagreeWithAnnotation, and the voteOnExistingAnnotation fallback paths).
- **`runWithConcurrency` helper** in `shared_api.js` — bounded-pool parallel execution used to drive the validation, prevention, and action loops.

### Changed
- **Bulk action prefetch uses v2 search endpoint** (#39) — `generatePreActionStates` now calls `/v2/observations` with a selective `fields` parameter (just `id`, `uuid`, `identifications` subfields, `ofvs.field_id/value`, `project_observations.project.id`, `reviewed_by`) and `per_page=200`. Replaces seven v1 multi-ID round-trips (~3.6 MB) with one v2 round-trip (~64 KB). `makeAPIRequest` now detects `/v2/` prefixes and routes them to the v2 base instead of the v1 prefix.
- **`generatePreActionStates` skips `/subscriptions` GETs** when no `follow` action is configured (#37) — the only consumer of `isSubscribed` is the follow undo branch. Annotation, project, field, taxon-id bulks were paying N serial GETs for unread data.
- **`handleStateRestoration` early-returns** when nothing was captured to restore (#38) — annotation-only bulks were paying a 500ms `delay` per observation for a no-op check.
- **`addAnnotation` retries 429 inline** before falling through to `voteOnExistingAnnotation` (#36) — `addAnnotation` was bypassing `makeAPIRequest`'s retry by using raw fetch and treating any non-OK response (including throttling) as a "duplicate annotation, vote on it" case, doubling rate-limit pressure under throttling.
- **Validation loop parallelized** at concurrency 8 (#45) — `validateBulkAction`'s per-observation `getFieldValueDetails` GETs now run in parallel instead of serially. Validating a 200-obs OF bulk dropped from ~30s to ~6s.
- **Prevention loop parallelized** at concurrency 8 (#45) — `handleFollowAndReviewPrevention` per-observation calls now run in parallel.
- **Per-obs action loop parallelized** at concurrency 8 (#45) — the inner per-action loop within one observation stays sequential (actions must run in declared order); concurrency applies across observations. Mid-bulk cancellation uses a flag rather than `break` so in-flight workers drain cleanly. iNat's effective POST throughput is ~7-8 req/s in our tests; conc=8 saturates that without 429s.
- **`storeUndoRecord` evicts oldest entries** when approaching the 10 MB `chrome.storage.local` quota and surfaces `chrome.runtime.lastError` on failure (#40) — heavy users were silently losing undo records past 10 MB with no indication anything was wrong.
- **URLgen full-state persistence** (#46) — `saveInputs` now writes every key that `loadInputs` reads (static inputs, quality grades, reviewed status, search-on, licenses, observation sources, geographic bounding box, custom-list selections, and dynamic action fields). Previously only action boxes persisted across sessions. After a restore, visibility-controlling radios (date type, geo search type) fire change events so their containers show/hide correctly.
- **URLgen default state**: all three quality grades (Casual, Needs ID, Research) and `reviewed=any` are now checked by default and on Reset.

### Fixed
- **v2 prefetch subfield bug** (#39 follow-up) — `:!t` on a complex type only includes the key, not its subfields. The initial v2 migration used `ofvs:!t` (came back as `[{}]`) and `project_observations:!t` (missing `project.id`). Now enumerates `ofvs:(field_id:!t,value:!t)` and `project_observations:(project:(id:!t))` explicitly so the data downstream code reads is actually present.

### Removed
- **Dead `qualityMetric` skip chain** (#41) — `executeAction`, `determineIfActionShouldExecute`, and both `getCurrentQualityMetricState` definitions formed a chain that was never called from the live bulk path. Deleted. The functional gap (skip qualityMetric vote when obs already has it) is real but separate.
- **`performSingleAction` unused `isIdentifyPage` parameter** (#42) — the third argument was unread in the function body and the bulk call site was passing pre-action state into it with a misleading comment. Cleaned up.

## [3.2.3] - 2026-05-10

Patch release eliminating a third-party CDN dependency discovered during the Chrome Web Store submission pass.

### Removed
- The remote stylesheet link to `cdnjs.cloudflare.com/ajax/libs/font-awesome/...` previously included by `URLgen.html`. FontAwesome was used only for two draw-control icons on the URL filter generator's map (`fa-square-o`, `fa-circle-o`) and was loading from a CDN at runtime — meaning Cloudflare saw users' IPs every time URLgen.html opened. This contradicted the privacy policy's claim of no third-party hosts beyond iNaturalist (and GitHub for explicit issue-reporter clicks). Now removed.

### Changed
- The two draw-control icons are now inline SVGs in `URLgen.js`, using `currentColor` so they inherit the surrounding link color. Zero additional payload; no remote loads; no font files.

### Note
References to `.fa-*` classes in `content.js` are unchanged — they query iNaturalist's own page DOM (iNat already loads FontAwesome on its pages) and never required us to ship the library.

## [3.2.2] - 2026-05-10

Patch release hardening innerHTML usage flagged by Mozilla AMO's static validator. v3.2.1 passed AMO validation with 0 errors but 49 innerHTML warnings, which AMO's reviewer-facing checklist warns can lead to manual rejection. This release audits every flagged location and applies defensive escaping.

### Added
- `escapeHtml(str)` helper in `shared_api.js` — escapes `& < > " '` for safe interpolation into innerHTML template literals.
- `safeUrl(url)` helper in `shared_api.js` — validates that a URL uses http/https; returns empty string for `javascript:` or other unsafe schemes (defense for `<img src>` and `<a href>` attributes).

### Fixed (security hardening, no functional change)
- **Configuration list rendering** (#35) — `${config.name}` and `${config.id}` (user-supplied via the options page) are now escaped when rendered in the configurations display. (`options.js`)
- **Personal lists rendering** (#35) — `${list.name}` and `${list.id}` are now escaped. (`options.js`)
- **Import modals** (#35) — `${set.name}` and `${list.name}` from user-imported JSON files are now escaped. This was the most exploitable surface: a malicious .json shared with users could have injected scripts on import. (`options.js`)
- **Autocomplete suggestions** (#35) — user logins, display names, and icon URLs from iNaturalist API responses are now escaped/validated before insertion. (`shared_api.js`)
- **Taxon suggestion HTML** (#35) — `${taxon.name}`, `${taxon.preferred_common_name}`, and photo URLs are escaped/validated. (`shared_api.js`)
- **Action result modals** (#35) — observation IDs, error messages, action descriptions, and field values that flow into result modals are now escaped. (`shared_api.js`, `content.js`)
- **Bulk-action validation modal** (#35) — observation IDs, field names, current/proposed values are escaped in the pre-action confirmation modal. (`content.js`)
- **Tooltip content** (#35) — field names and values shown in field-conflict tooltips are escaped. (`content.js`)
- **Action description preview** (#35) — the dynamic action descriptions on the bulk-action page escape user-controlled fields (project name, taxon name, comment body, tag text, etc.) before display. (`content.js`)
- **Bulk Action Errors modal** (#35) — error messages are escaped. (`content.js`)

### Note
The 49 `innerHTML` warnings will still appear in Mozilla's static-analysis report — the validator flags every `.innerHTML =` site regardless of whether interpolated values are escaped. The change is in the *content* of what flows through those sites: all user-controlled and external-API data is now `escapeHtml`-wrapped, with URL attributes additionally `safeUrl`-validated. 7 of the 49 warnings remain in `leaflet.js` (third-party, vendored).

## [3.2.1] - 2026-05-10

Patch release fixing Firefox AMO submission validation. v3.2 zip failed Mozilla's static validator with one blocking error and one warning that's becoming a blocker on future submissions.

### Fixed
- Restored `background.scripts: ["background.js"]` alongside `service_worker` in `manifest.json`. Dropping `scripts` in v3.1 (#25) was correct for Chrome MV3 but broke Firefox MV3, which uses `scripts` as the source of truth. Both browsers now point at the same file; each ignores the field it doesn't use. (#34)
- Added `browser_specific_settings.gecko.data_collection_permissions: { required: ["none"] }` to declare that the extension does not collect or transmit user data. Required by Mozilla's new built-in data-consent model for new versions going forward. (#34)

## [3.2] - 2026-05-09

### Added
- In-extension issue reporter — new "Report an Issue or Suggest a Feature" section on the options page. Opens a pre-filled GitHub issue in a new tab with type (bug / feature / question), title, description, and an auto-injected Environment section (extension version + parsed browser+version). Labels are pre-applied via the `?labels=` query param. No OAuth or auth storage. (#24)

### Changed
- URLgen map tile provider switched from raw OpenStreetMap to CartoDB Voyager. Direct OSM use was hitting OpenStreetMap's Tile Usage Policy rate limits, causing intermittent "registration required" overlays for users. Voyager is built on OSM data (so attribution stays valid) and has a generous unauthenticated free tier. (#33)

## [3.1] - 2026-05-07

First tagged release as a standalone repository. The tool itself — previously bundled in the Phenology repo (versions 1.x and 2.x) — has been in active use by iNaturalist power users for some time; this release packages the post-split work and prepares it for distribution via the Chrome Web Store and Firefox AMO.

### Added
- Tags feature — bind iNat observation tag actions to buttons / shortcuts (#3)
- Custom prompt-at-runtime modal for observation-field values, rendered in a `<dialog>` element so input focus works reliably on iNat pages (#2)
- Bulk-action runtime prompts fire once before any observation is touched, instead of once per observation (#32)
- Action description previews for `addTag` and `addToList` in the configuration list (#31)
- README, LICENSE (MIT), and store-listing metadata in `manifest.json` (#19)
- CI runs on the `dev` branch (#13)

### Changed
- Centralized iNat API base URL and identify-page query string into `shared_api.js` constants (#22)
- 429 retry/backoff is now built into `makeAPIRequest` — the per-call `fetchWithRetry` helper is gone (#17)
- `debugLog` moved to `shared_api.js`; variadic, available from all load contexts (#16)
- Console logs route through `debugLog` — silent unless `enableDebugMode()` is enabled (#16)
- Quieter dev console: fully-handled error paths and gated debug instrumentation no longer pollute the console (#15, #30)
- CI bumped `actions/checkout` and `actions/setup-node` to v4; opted into Node 24 for JS actions (#29)
- Dropped `background.scripts` from the manifest; service-worker-only (#25)
- Phenology predictor moved to its own feature branch (not part of this release)

### Fixed
- Verified that tag-write PUTs do not reset other observation fields (`description`, `place_guess`, `geoprivacy`, lat/lng, `positional_accuracy`); combined with `ignore_photos: 1`, tag actions are now safe (#18)
- `safeErrorString` infinite recursion when an Error referenced itself transitively in `cause` chains (#12)
- Null reference crashes in DOM query chains
- Storage write failures during config-set rename now surface to the user instead of silently dropping (#14)
- Dead duplicate `refreshMap` definition removed (#23)
- Premature `setupAnnotationDropdowns` call before target DOM existed (#28)
- `searchLayer` scoping bug — promoted to file scope (#27)
- Error objects in dev console now render via `safeErrorString` instead of `[object Object]` (#26)

## [3.0] - 2026-02-07

Initial port of the existing tool from the Phenology repo into its own standalone repository. Used in unpacked / dev-install form by existing users while release-prep work was completed for 3.1.

[Unreleased]: https://github.com/Megachile/inathelperJS/compare/v3.6.4...HEAD
[3.6.4]: https://github.com/Megachile/inathelperJS/releases/tag/v3.6.4
[3.6.3]: https://github.com/Megachile/inathelperJS/releases/tag/v3.6.3
[3.6.2]: https://github.com/Megachile/inathelperJS/releases/tag/v3.6.2
[3.6.1]: https://github.com/Megachile/inathelperJS/releases/tag/v3.6.1
[3.6.0]: https://github.com/Megachile/inathelperJS/releases/tag/v3.6.0
[3.5.1]: https://github.com/Megachile/inathelperJS/releases/tag/v3.5.1
[3.5.0]: https://github.com/Megachile/inathelperJS/commit/bafd9a0
[3.2.3]: https://github.com/Megachile/inathelperJS/releases/tag/v3.2.3
[3.2.2]: https://github.com/Megachile/inathelperJS/releases/tag/v3.2.2
[3.2.1]: https://github.com/Megachile/inathelperJS/releases/tag/v3.2.1
[3.2]: https://github.com/Megachile/inathelperJS/releases/tag/v3.2
[3.1]: https://github.com/Megachile/inathelperJS/releases/tag/v3.1
[3.0]: https://github.com/Megachile/inathelperJS/commit/2cd1cf8
