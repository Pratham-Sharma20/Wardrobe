# Wardrobe architecture review and remaining implementation plan

## Implementation progress

The local restore and wear fixes in step 1 are implemented. Restore previews the replacement, validates the backup and commits all four stores together. Wear logging and undo commit the item and outfit changes together. Removing an outfit from Saved preserves its wear history.

All 22 frontend tests, lint and the production build passed after these changes. A separate headless Edge check injected late write failures into restore, wear logging and undo using native IndexedDB. Each failed operation preserved the complete previously committed synthetic closet.

Step 2 browser verification passed in Edge with desktop keyboard-only navigation and touch emulation at 320 × 640 and 390 × 844. Each profile created ten items, attached a synthetic photo, generated and saved an outfit, logged and undid wear, edited and filtered the closet, exercised laundry and archive, deleted an item, then restored an equivalent export after reload. Both simulated storage failures kept the draft available for retry. The six Playwright cases and 22 frontend tests passed, along with lint and build.

The browser runs exposed and verified fixes for keyboard focus escaping dialogs, horizontal overflow in narrow grids and item-save errors hidden behind the form. Automated ten-item entry through the first suggestion took 2.6 s and 2.8 s on the two mobile profiles and 6.4 s with keyboard navigation. The ten-minute human usability benchmark and physical-phone checks remain open.

Step 3 passed locally against a disposable MongoDB 8 server. The cloud API requires MongoDB and a configured JWT secret at startup. The database-backed readiness endpoints returned 503 during a live outage, the process liveness endpoint stayed at 200, and readiness recovered after MongoDB restarted. A fresh Uvicorn process returned the same items, photos, saved outfit and wear history, and settings, and accepted the surviving account's credentials.

All 11 backend tests passed, with one test-client deprecation warning. Tests also verified owner-scoped indexes, cross-account isolation, rejection of a deleted account's old token after same-email registration, cleanup of an interrupted deletion on startup, and rejection of a write overlapping deletion. The Cloud API CI workflow runs the API restart suite against a MongoDB service container. Step 4 passed locally. A fresh Edge profile signed in, restored the previous backup after MongoDB rejected the third chunk of a replacement, rendered the recovered photo, and re-exported equivalent closet data. The source closet retained its edits. A subsequent successful replacement also restored correctly. All 13 backend/integration tests passed.

Step 5 adds opt-in per-account sync. Each device retains its local edits, common record revisions and pending write receipts in IndexedDB. Metadata is paginated, photos are verified before publication, and deletions retain a revision. Edits to different fields merge automatically. Overlapping changes stay available for explicit resolution. With the app open, reconnect or a periodic poll resumes synchronization. Manual backups remain independent.

Two isolated Edge profiles on a real MongoDB-backed API exercised concurrent edits, same-field conflict resolution, offline deletes, loss of an acknowledgement before an offline delete, interrupted photo transmission, and account switching with a queued photo. The peer recovered the complete intended record and photo, and switching back restored the other account’s separate closet.

Step 6 was exercised locally. The database rehearsal stops a disposable MongoDB, archives its files, restores them to a separate directory, and starts MongoDB from that directory. API checks cover account access, item history, outfits, settings, snapshot integrity, sync revisions and sample PNG bytes. Deleting one restored account removes its live records across collections, rejects its old session and preserves another account’s identical photo. Historical offline archives retain their point-in-time contents.

The initial recommendation comparison matched all ten core combinations but missed optional footwear on the server. After aligning selection and scoring, the local Edge-to-API comparison matched 50 of 50 ranked positions across Separates, One-piece, Saree, Kurta and Lehenga. Each type passed four scenarios covering optional pieces and wear recency, winter layers and seeded ranking, an edited color table, and likes and dislikes. The regression compares ordered piece IDs, complete signatures, base keys and numeric scores. Equal scores use deterministic ID tie-breaks regardless of storage order.

The Cloud beta GitHub Actions workflow includes lint, unit tests, build, mobile and keyboard browser checks, Mongo restore and deletion, cloud recovery, sync and the five-type comparison. Hosted execution is pending the owner's branch push.

## Initial review and release decision

The local closet is ready for an internal demonstration with sample data. A pilot with people's own wardrobes should wait for reliable restore and wear-history writes. The cloud service is a working API prototype. The browser can upload a snapshot and request account deletion. Someone signing in on a second device cannot yet recover their closet through the app.

This plan targets a local pilot first and an opt-in cloud beta second. It assumes the project will retain the implemented MongoDB adapter. The [original product brief](AI%20Wardrobe%20Implementation%20Plan.md) specifies Supabase/Postgres. Confirm the database choice before committing to hosting or vector storage.

## Architecture today

| Boundary | What works today | Consequence for the next release |
| --- | --- | --- |
| React screens and application state | Closet, Outfit Studio and Insights share React state in App.jsx. Local writes, notifications, undo and migration are coordinated there. | Move operations that must succeed together into the persistence adapter. Update React state when the operation commits. |
| Browser storage and domain logic | IndexedDB separates items, photos, outfits and settings. The JS outfit engine and analytics functions run locally. Backup export hydrates all four stores into JSON. | Keep this path independent of sign-in. Use the existing export as the compatibility fixture for local restore and cloud migration. |
| Cloud boundary | The Insights panel accepts a backend URL and bearer token. FastAPI exposes account, CRUD, recommendation and migration routes. Controllers use a store interface with in-memory and Mongo implementations. Mongo scopes records and indexes by owner. | Keep the store interface. Exercise the actual Mongo adapter and introduce an authenticated app session before promising recovery or ongoing sync. |
| Recommendation engines | The browser uses optional pieces, recency and feedback. The Python engine generates core pieces and scores colors and exact feedback. | A cloud result can differ for the same wardrobe. Reuse browser recommendations after download for the first beta. Define parity before exposing server recommendations as interchangeable. |

## Findings at the initial review

| Priority | Finding and user impact | Source |
| --- | --- | --- |
| P0 local | Restore validates only part of the backup, clears three stores, then writes records individually. Invalid outfit data or a quota error after clearing can replace a working closet with a partial one. Item and photo saves also commit separately. | [IndexedDB adapter](src/storage/indexedDb.js) · validateBackupPayload, saveItem, importBackup |
| P0 cloud | A missing Mongo URI silently selects process memory. Health always reports MongoDB. A user can receive a successful upload and lose it on restart. The documented startup command also does not load the copied .env file. | [Store selection and health](backend/app/main.py), [environment settings](backend/app/config.py), [setup](README.md) |
| P0 cloud | Migration upserts each record separately and checks only that expected item IDs exist. Counts come from the request. Wrong photo content, missing outfit data or stale settings can go undetected. A failed upload can also partially overwrite an existing cloud closet. | [MigrationController](backend/app/controllers.py) |
| P0 cloud | Account deletion removes stored data, but authentication accepts an unexpired token without checking whether its account still exists. A deleted session can continue to authorize wardrobe writes. The deletion test currently expects authenticated list access to succeed afterward. | [Authentication dependency](backend/app/middlewares.py), [API tests](backend/tests/test_api.py) |
| P1 local | Logging an outfit wear updates the pieces before saving the outfit. A failed outfit save returns null, yet the caller still announces success. Removing a saved outfit with no feedback also deletes its record even if it has wear history. | [Wear, undo and saved-outfit handlers](src/App.jsx) |
| P1 cloud | Everyday edits stay in IndexedDB. The browser has no sign-in or cloud restore flow. Mongo item listing also loads every photo, including when the controller only needs item metadata to rank outfits. | [Cloud client](src/api/cloudClient.js), [Insights](src/components/InsightsView.jsx), [Mongo adapter](backend/app/store.py) |

## Implementation sequence and acceptance criteria

1. **Make the local closet safe for a pilot.** Validate the backup version, unique IDs, item and outfit shapes, photos and settings before a replacement. Preserve supported older exports and saved references to removed items. Show replacement counts and require confirmation. Commit restore in one four-store transaction. Give item/photo edits, wear and undo their own atomic operations. Preserve wear history when unsaving. Test a mid-restore failure, failed outfit write, repeated clicks and a reload after undo. **Exit when** the previous backup survives an aborted restore intact, a successful round trip preserves all records and photos, and failed wears change neither counters nor the success message.

2. **Verify the local user journey.** Run a real-browser flow from empty closet through photo entry, suggestions, save, wear, undo, export and restore. Check mobile layout, keyboard-only dialog traversal and focus return. Repeat with storage unavailable and a full quota. Use the brief's benchmark of entering ten pieces and finding a valid outfit in under ten minutes. **Exit when** the journey passes on desktop and mobile, the timing is recorded, and users can recover from each storage error. This gate releases the local pilot independently of cloud work.

3. **Make the API durable and account-aware.** In parallel with local work, make memory mode explicit for development/tests. Validate required configuration at startup, document a working environment-file command and add a readiness probe that checks Mongo connectivity. Check active account state for protected operations and make deletion retryable across collections. Run Mongo-backed CI tests for unique indexes, ownership of items/photos/outfits/settings, restart persistence and deletion. **Exit when** an unavailable database fails readiness, a restart preserves a test wardrobe and an old session receives 401 after deletion.

4. **Deliver a verified cloud backup and restore.** After steps 1 and 3, define a versioned snapshot contract and an explicit policy for an existing cloud closet. Stage and validate a complete upload before publishing it. Read back and compare canonical records, photo content, outfit history and settings. Add register, sign-in, sign-out, expiry handling and a restore preview in the UI. Tie cloud actions to the displayed account and ask before uploading local photos. **Exit when** a real browser can upload, sign in with a clean profile and recover an equivalent export. An interrupted upload must preserve the previous cloud snapshot and the local copy. A retry must produce one complete snapshot.

5. **Deliver ongoing sync if included in the release.** Build on the authenticated round trip. Define per-record revisions, deletion markers and a conflict policy. Persist pending changes locally and replay them idempotently after reconnect. Scope pending writes to their account. Fetch item metadata separately from photo content, paginate large closets and enforce server-side payload limits. **Exit when** a two-device test covers concurrent edits, offline deletes, interrupted photo upload and account switching without silent data loss. Until this passes, label the shipped feature cloud backup and restore.

6. **Qualify the cloud beta and later features.** Automate frontend tests, lint, build, API tests and the Mongo/browser round trip. Rehearse database restore and account deletion with synthetic photo data. Compare browser and server recommendations on shared fixtures for all five outfit types before enabling server ranking. For Phase 3, ship consent-based background removal, editable suggested tags and optional weather separately. Measure tag accuracy and ranking preference against the local rules and verify fallbacks on provider failure. For Phase 4, prototype purchase comparison using incremental valid outfit counts, then evaluate similarity search and opt-in restyle, repair, swap or donation suggestions. Select vector storage after the database decision. Use the proposed 10–15-person pilot to measure wardrobe use, selection time and purchases skipped before expanding those features.

## Verification from the initial review

| Check | Observed result | Scope |
| --- | --- | --- |
| npm test | 15 tests passed across 5 files | Engines, photo handling, simulated IndexedDB and screen components |
| npm run lint / npm run build | Both passed | Static checks and production bundle generation |
| Backend pytest | 7 tests passed, one Starlette/httpx test-client deprecation warning | FastAPI with the in-memory store. The Mongo class test checks importability only. |

Real Mongo persistence, browser-to-API recovery, mobile and keyboard use, interruption recovery and pilot timing remain unverified. Those are explicit acceptance gates above.
