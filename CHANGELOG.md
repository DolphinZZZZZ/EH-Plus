# Changelog

## 1.1.2

- Wait for the main image before starting the pager. Stitch pages locally when the image and its verified next link are cached.
- Share reader HTML and H@H downloads between tabs, viewers, cache fill and preload. Follow shared-image pointers and reuse links from the open page.
- Batch gallery index reads, reuse recently delivered images, and check capacity incrementally between full inventories.

## 1.1.1

- Apply storage limit changes without requesting directory access. Keep the new limit when reauthorizing the same directory or finishing a migration.
- Increment the patch version automatically when building a changed project. Rebuilding unchanged sources keeps the current version.

## 1.1.0

- Pin the unpacked extension ID with a public key. Switching from a path-based ID requires a one-time installation and directory reauthorization.
- Add a separate reader progress slider with local previews, page status markers, auto-hide, pinning and top/bottom placement.

- Resume from the visible page, search and pin history, manage cache by gallery, and recover failed page appends in place.
- Add reader sizing, zoom, panel auto-hide, keyboard navigation, quick jump and cache benefit statistics.
- Isolate history reads, hydrate directory cache on demand, respect storage switches, and correct matrix scope and page offsets.
- Share page loads, count whole responses against concurrent limits, stop stale work, and honor rate limits.
- Build and test in one location under dist.


## 1.0.3

- Rename the visible project branding, unpacked build directory, and Release archive to `EH-Plus`, keeping the former full-width-plus mark only in the icon artwork.
- Prefer the fixed `EH-Plus.zip` Release asset while retaining download compatibility with already-published legacy asset names.
- Document that an existing 1.0.2 installation cannot discover a Release containing only the newly named asset, so the first renamed release requires a manual download unless a one-time legacy alias is also attached.
- Reconcile cached update-check results with the installed version so an older Release such as 1.0.2 is not still shown as new after upgrading to 1.0.3.

## 1.0.2

- Enable `Prefer local cache` and the built-in auto pager by default for new or missing settings while preserving an explicitly saved disabled state.
- Build a fixed unpacked directory under `dist` and Downloads for browser loading, plus a fixed unversioned ZIP asset for GitHub Release upload and download.
- Fix storage accounting so image-record metadata, history/index records, runtime settings, account/Dawn/statistics/migration/cleanup state, and directory `records/` indexes contribute to “Other” usage without double-counting image bodies.
- Apply the allocated storage limit consistently as `image budget = allocation - logs - other`, and move the completed simulation-only phase into the planning document's historical appendix.
- Correct the default browser-storage address and profile-path guidance to use the MV3 extension origin and extension ID instead of E-Hentai/ExHentai site origins; existing cache data stays in place and requires no migration.
- Scan an authorized custom directory on extension update and whenever it is selected again, restore its state/settings/statistics/logs, and keep its existing history and image records while migrations and future cache writes append to the same store.
- Make the title “New version” notice ask before downloading the fixed Release ZIP; keep the currently published legacy ZIP name compatible, reject unrelated/source assets, bind downloads to the official repository and the latest selected asset, and remember a declined release only until a different newer version appears.
- Replace developer-specific installation paths in public documentation with portable `%USERPROFILE%` examples.
- Keep only the adopted 1024px icon master and generated manifest sizes in published source; unused icon candidates and the applied-preview contact sheet remain local-only, and every build entrypoint excludes design-only images from release packages.

## 1.0.1

- Serialized custom-directory initialization and filesystem mutations so concurrent preload writes keep every page record and do not leave new conflicting temporary files.
- Added an explicit authorization-loss state: the extension temporarily uses IndexedDB while preserving the custom-directory preference, synchronizes the visible storage status, and shows a dismissible reauthorization reminder before restoring directory storage after authorization succeeds.
- Rejects HTTP-success responses that explicitly return non-image MIME types, and prevents legacy explicit non-image records from being counted, hydrated, skipped as valid cache hits, or delivered as images while preserving valid gallery JSON metadata.
- Keeps release version metadata synchronized with the manifest, including persisted runtime state, the floating panel, and the popup.

## 1.0.0

- Renamed the project from `EH_Page_Enhancer` to the former full-width-plus branding across package names, build artifact names, display strings, and license attribution.
- Unified all protocol and storage naming on the `ehplus` stem before the first public release: message types `EHPE_*` → `EHPLUS_*`, storage keys `ehpe_*` → `ehplus_*`, IndexedDB names `ehp-preload-cache` → `ehplus-preload-cache` and `ehpe-directory-storage` → `ehplus-directory-storage`, CSS prefix `ehp-` → `ehplus-`, DOM markers `data-ehpe-*` → `data-ehplus-*`, alarm names `ehpe-*` → `ehplus-*`. Pre-1.0 test data (old preload cache, settings, and directory authorization) is not migrated; old `ehpe_*` storage keys are removed on install and cooperative-cache consumers must switch to the new message names.
- First version prepared for GitHub release; build outputs used a versioned package name at that time.
- Configured the in-extension project link and GitHub Releases update API for the `EH-Plus` repository.
- Built-in auto-pager stops at the real last page instead of re-appending it in a loop: both `/s/` and `/g/` controllers track already-inserted page keys/URLs and treat a repeated next link as the end.
- Scroll-triggered auto-paging now appends the configured immediate-pages count per trigger instead of a fixed default.
- Cleanup "older than N days" for images now strips only image bodies (IndexedDB blobs or directory image files) and keeps page metadata and statistics; size-limit eviction and the new-image write gate exempt protected images, and the allocated-storage cap is enforced against total occupancy (images + logs + other).
- External cache fill now also stores images without a resolvable `gid:pageNo` as temporary URL-keyed records, following the temporary-cache lifecycle.
- Panel fixes: storage group shows real migration cache bytes, migration progress counts only actually migrated entries, the new-image write-stop notice formats sizes, `/s/` hit rate shows `hits / reads` detail, the quota reset button shows the GP cost and the confirm box collapses when account data refreshes, and the check-in tab explains the Dawn event.
- Multi-page preload scheduling with focused-tab priority, per-page queue reconciliation/dedupe, and live concurrency/queue counters in the panel.
- Migration with per-entry verification, resume after interruption, cancel button, and progress display.
- Built-in auto-pager for `/g/` gallery pages in addition to `/s/` reader pages.
- Live reader image loading status line (cache hits, retries, failures) in the floating panel.
- Cache-first first-visit adoption of the stored setting when the per-origin hint is missing.
- Slimmed release package (~0.2 MB): design assets (icon candidates, 1024px source) are excluded from builds and backed up separately.
- Debounced runtime-state persistence, batched log writes, and serialized state updates in the service worker.
- Cache statistics now count read attempts (hit or miss) as visits; gallery metadata hits only count resource reads.

## 0.1.0

- Started the public version line at `0.1.0`; visible extension names, popup text, runtime mode, and storage notices no longer describe the package as a formal test build.
- Added the first offline local-test scaffold.
- Added shared pure JavaScript modules for storage, statistics, cleanup, migration, account parsing, Dawn parsing, reset body construction, formatting, and runtime coexistence.
- Added deterministic HTML/data fixtures and a generator for PNG image fixtures.
- Added Node test coverage for first-phase behaviors.
- Expanded the Page Preload-style floating panel with planned storage, image, logs, account/quota reset, Dawn, statistics, cleanup, migration, language, and debug controls.
- Kept settings inside the floating panel with immediate apply behavior and offline simulated backend responses.
- Made the language setting apply to the floating panel and popup together, avoiding mixed Chinese/English action buttons and quick settings.
- Added an about group inside the floating panel with current version, GitHub icon/link, GitHub-only source notice, free/open-source notice, paid-copy resale warning, and GitHub Release update/download wiring.
- Reduced the extension popup to a lightweight pointer so account status, cache, statistics, check-in, and settings stay in the page floating panel.
- Added a colors group for customizing status and matrix dot colors with dot buttons, color pickers, and hex inputs.
- Added a 7-day throttled GitHub update check path and a clickable title notice for available updates.
- Removed placeholder GitHub-home links and fake update language; update checks only query real GitHub Releases when a project repository and Release API are set.
