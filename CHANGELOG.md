# Changelog

## 1.6.2 - 2026-12-13

Queue multiple all-pages jobs directly from the tagger. Each submission captures its own selection and settings. Submission errors appear inline.

## 1.6.1 - 2026-12-13

All-pages jobs now handle legacy performer gender filters like the tagger preview, show performer creation settings before queuing, and fill in newly created performers from scraper results.

## 1.6.0 - 2026-12-13

Apply all - all pages queues the filtered video IDs in Cove Jobs. Owner access and a Cove build supporting /api/videos/find-ids are required. The job searches each page, applies qualifying top results and reports progress. Saved match rules apply even when unmatched results are visible.

## 1.5.1 - 2026-12-12

Apply all now counts and applies ready visible matches when the extension hides results. Cancel stops subsequent imports.

## 1.5.0 - 2026-12-11

Hide unmatched results by default on opening the video tagger. Change this under Button default state. While hiding unmatched results, Apply all is blocked if it would include hidden unsaved results.

## 1.4.1 - 2026-12-11

Renamed the tagger settings section to “Show/Hide unmatched button settings”.

## 1.4.0 - 2026-12-11

The video tagger settings now let you filter the selected match by duration difference and fingerprint match count. Hide Unmatched defaults to a 10-second tolerance and at least one fingerprint match.

## 1.3.2 - 2026-09-26

- Fix saved settings appearing to reset after refresh and scraping continuing to use default values: the settings endpoint now correctly returns stored settings.
- Add HTTP regression checks for settings save/read round trips and error responses.

## 1.3.1 - 2026-09-06

- Restore toolbar injection after Cove 1.3 wrapped the native Scrape All control in a strategy-menu container.
- Require explicit Cove permissions for reading and updating Better Scrapers settings.

## 1.3.0 - 2026-08-05

- Add a Scrape Selected action that appears when one or more video-tagger rows are selected.
- Apply rolling batches, exponential backoff, and optional automatic saving to selected-only scraping.

## 1.2.0 - 2026-08-04

- Refill retry batches with new videos so successful slots do not sit idle during 429 backoff.
- Keep rate-limited videos in the rolling queue until they scrape successfully.
- Add an opt-in Automatically save after scrape setting.

## 1.1.1 - 2026-08-04

- Enable exponential backoff by default and raise its default maximum to 600 seconds.
- Retry every 429-limited row until it succeeds, capped at the maximum delay, before advancing to the next batch.
- Scope scrape and save actions strictly to video-tagger rows so Scrape All cannot trigger Global Search.
- Wait for an observed loading cycle before counting a row as successfully scraped.
- Display the settings Save button with normal-weight text.

## 1.1.0 - 2026-08-04

- Fix settings loading when Cove returns a null settings payload.
- Add optional exponential retry backoff for HTTP 429 scraper failures.
- Add a configurable maximum backoff, defaulting to 120 seconds.
- Match the Duplicate Manager settings-save button.

## 1.0.2 - 2026-08-04

- Reduce Save All to the same 24px height as Scrape All.

## 1.0.1 - 2026-08-04

- Match Cove's native Scrape All and Save button utility classes.
- Add the native cloud-download and check icons.
- Preserve button icons while showing running-state labels.

## 1.0.0 - 2026-08-04

- Add a rate-limited replacement for Video Tagger's **Scrape All** action.
- Add a green **Save All** action for saving selected scraper matches.
- Add configurable batch size and inter-batch pause settings (both default to 5).
