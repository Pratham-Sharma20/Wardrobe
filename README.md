# AI Wardrobe — Phase 1 & Phase 2 (MongoDB)

A local-first personal wardrobe and rule-based outfit studio built with React + Vite, with a Phase 2 FastAPI + MongoDB account and cloud backup backend.

## Setup & Scripts

### Frontend (React + Vite + Vitest)

```bash
npm install
npm run dev      # Start local Vite dev server
npm test         # Run Vitest + React Testing Library suite
npm run test:e2e # Run the local closet workflow with touch emulation and keyboard navigation
npm run lint     # Run oxlint
npm run build    # Production build to dist/
```

The browser suite starts its own local Vite server and uses synthetic wardrobe data in isolated browser profiles. On Windows it uses installed Microsoft Edge. On other platforms, install Playwright Chromium with `npx playwright install chromium` before running the suite.

### Backend (FastAPI + MongoDB)

Start MongoDB, then run these commands in PowerShell from the project root.

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Set `MONGODB_URI` to your server and `JWT_SECRET` to a private random value in `backend/.env`. Keep that value across API restarts. The database name defaults to `ai_wardrobe`. Start from the backend directory with the environment file loaded.

```powershell
.venv\Scripts\python.exe -m uvicorn app.main:app --env-file .env --reload
```

Startup validates configuration, creates unique indexes and resumes interrupted account deletions. The API requires a reachable MongoDB at startup. After startup, `/ready` and the existing `/health` probe MongoDB on each request and return HTTP 503 during an outage. `/live` reports API process liveness. The in-memory adapter is available through explicit test injection.

Run the backend suite from the project root. Set `MONGOD_BINARY` to your installed executable to test both database and API restarts with a disposable local database.

```powershell
$env:PYTHONPATH = 'backend'
$env:MONGOD_BINARY = 'C:\Program Files\MongoDB\Server\8.0\bin\mongod.exe'
backend\.venv\Scripts\python.exe -B -m pytest backend/tests -q
```

The Cloud beta workflow launches disposable MongoDB containers through `MONGOD_BINARY` so it can rehearse a cold database restore. For an existing test server, set `TEST_MONGODB_URI` instead. That mode restarts the API and creates and removes a unique test database. When neither test variable is set, pytest skips the Mongo integration test.

### Account and cloud backup

Open **Saved & Insights → Cloud backup** to register or sign in. The frontend uses `http://localhost:8000` by default. For another deployment, set `VITE_WARDROBE_API_URL` before starting or building Vite and include the frontend origin in the API’s `CORS_ORIGINS`.

**Back up closet** previews the destination account and the item, photo and outfit counts. Confirming replaces the account’s saved backup with this local export, including history, settings and references to removed pieces. **Restore from cloud** previews the replacement before writing to IndexedDB. Signing out clears the tab’s session and keeps its local closet. Accounts with only records from the earlier migration API can restore the fields retained by that migration.

`PUT /api/backup` accepts a complete version 1 browser export. MongoDB stages it in 1 MiB chunks. The server reads every byte back before atomically publishing the new backup, and `GET /api/backup` checks its digest on download. An interrupted staging operation leaves the previous version readable. A later upload or account deletion reclaims stranded chunks. After a connection loss during final publication, restore preview can be used to check the saved version. Cloud backup is manual.

To include the fresh-profile recovery test in the backend suite, set `$env:RUN_CLOUD_BROWSER = '1'` alongside the Mongo test variable above. It uses the existing Playwright setup and a disposable test database that rejects the third chunk of a replacement upload.

### Ongoing device sync

Sign in under **Saved & Insights**, choose **Enable ongoing sync**, and confirm which local items and photos to copy. Repeat on the other device using the same account. Each account has its own IndexedDB closet on each device. Signing out returns to the original local closet. Signing back in resumes that account’s pending work. Manual backups remain separate restore points.

With the app open, devices check for changes every three seconds and on reconnect. Local records and the last acknowledged versions persist across reloads. Independent field edits merge automatically. For overlapping edits or an edit against a deletion, **Resolve conflicting edits** shows both versions and lets you choose. Deletions remain as revisioned markers for offline devices. Photos upload and verify before an item can reference them. Interrupted transfers retry the whole photo. The API pages metadata separately and limits individual record requests to 128 KiB and encoded photos to 8 MiB. Per-account photo content and deletion markers are retained until account deletion.

The cloud browser suite also exercises two-device sync, including a lost server acknowledgement, offline deletion, conflicting edits, photo retries, and account switching.

## Phase 1 Features (1A, 1B, 1C)

- **1A — Local-First Closet & Backup**: Add, edit, archive/unarchive, and permanently delete items stored in IndexedDB (`ai-wardrobe-local-db`). Includes photo preview with client-side resizing/compression, 5 MB limit, explicit HEIC rejection, Western/Traditional/Fusion categories (`saree`, `blouse`, `kurta`, `lehenga`, `choli`, `dupatta`, etc.), editable manual tags, and single-file JSON **Export / Import Backup** for all records, photos, outfits, and settings.
- **1B — Rule-Based Outfit Generator**: Supports all 5 outfit types (**Separates**, **One-piece**, **Saree**, **Kurta**, **Lehenga**), excludes archived and laundry items, filters by occasion, season/manual weather, and comfort/modesty/accessibility preferences, uses an editable color-pair compatibility table (neutrals match anything), lowers scores for recently worn items and disliked combinations, returns up to 5 outfits (capping any item at 2 appearances when the closet allows it), and explains every result as rule-based.
- **1C — Feedback & Wear Tracking**: Save, like, and dislike outfits; log wears with **Undo**; track wear count and last-worn date per item; surface neglected items (default 30 days, configurable by the user, counting from date added if never worn); show cost per wear only when price and wear count (`> 0`) exist; and display `[Removed item]` in saved outfits if an item is permanently deleted.

## Phase 2 Architecture (MongoDB)

- **Database & Indexes** ([db.py](backend/app/db.py)): MongoDB collections (`users`, `wardrobe_items`, `wardrobe_outfits`, `wardrobe_photos`, `wardrobe_settings`) with compound unique indexes scoped by `userId`.
- **Schema Models** ([models.py](backend/app/models.py)): Pydantic v2 request, response, and MongoDB document models.
- **Middlewares** ([middlewares.py](backend/app/middlewares.py)): Security headers middleware, salted scrypt password hashing, and JWT Bearer authentication (`get_current_user`).
- **Controllers & Routes** ([controllers.py](backend/app/controllers.py), [routes.py](backend/app/routes.py)): User registration/login, user-scoped closet & photo APIs, rule-based recommendations, legacy record migration, verified snapshot backup and restore, and full account deletion.

## Roadmap (Later Phases)

- **Phase 3**: Opt-in background removal (rembg), opt-in vision-assisted tagging with user confirmation, Open-Meteo weather integration, and AI ranking evaluated against the rule-based baseline.
- **Phase 4**: Potential purchase compatibility checks and restyling, repair, swap, or donation suggestions for neglected pieces.
