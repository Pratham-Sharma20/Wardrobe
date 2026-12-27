# AI Wardrobe — Phase 1 & Phase 2 (MongoDB)

A local-first personal wardrobe and rule-based outfit studio built with React + Vite, with a Phase 2 FastAPI + MongoDB cloud sync backend.

## Setup & Scripts

### Frontend (React + Vite + Vitest)

```bash
npm install
npm run dev      # Start local Vite dev server
npm test         # Run Vitest + React Testing Library suite
npm run lint     # Run oxlint
npm run build    # Production build to dist/
```

### Backend (FastAPI + MongoDB)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
uvicorn app.main:app --reload
```

Run backend tests:

```bash
$env:PYTHONPATH='backend'; backend\.venv\Scripts\python.exe -m pytest backend\tests -v
```

## Phase 1 Features (1A, 1B, 1C)

- **1A — Local-First Closet & Backup**: Add, edit, archive/unarchive, and permanently delete items stored in IndexedDB (`ai-wardrobe-local-db`). Includes photo preview with client-side resizing/compression, 5 MB limit, explicit HEIC rejection, Western/Traditional/Fusion categories (`saree`, `blouse`, `kurta`, `lehenga`, `choli`, `dupatta`, etc.), editable manual tags, and single-file JSON **Export / Import Backup** for all records, photos, outfits, and settings.
- **1B — Rule-Based Outfit Generator**: Supports all 5 outfit types (**Separates**, **One-piece**, **Saree**, **Kurta**, **Lehenga**), excludes archived and laundry items, filters by occasion, season/manual weather, and comfort/modesty/accessibility preferences, uses an editable color-pair compatibility table (neutrals match anything), lowers scores for recently worn items and disliked combinations, returns up to 5 outfits (capping any item at 2 appearances when the closet allows it), and explains every result as rule-based.
- **1C — Feedback & Wear Tracking**: Save, like, and dislike outfits; log wears with **Undo**; track wear count and last-worn date per item; surface neglected items (default 30 days, configurable by the user, counting from date added if never worn); show cost per wear only when price and wear count (`> 0`) exist; and display `[Removed item]` in saved outfits if an item is permanently deleted.

## Phase 2 Architecture (MongoDB)

- **Database & Indexes** ([db.py](backend/app/db.py)): MongoDB collections (`users`, `wardrobe_items`, `wardrobe_outfits`, `wardrobe_photos`, `wardrobe_settings`) with compound unique indexes scoped by `userId`.
- **Schema Models** ([models.py](backend/app/models.py)): Pydantic v2 request, response, and MongoDB document models.
- **Middlewares** ([middlewares.py](backend/app/middlewares.py)): Security headers middleware, salted scrypt password hashing, and JWT Bearer authentication (`get_current_user`).
- **Controllers & Routes** ([controllers.py](backend/app/controllers.py), [routes.py](backend/app/routes.py)): User registration/login, user-scoped closet & photo APIs, rule-based recommendations, verified local-to-cloud backup migration, and full account deletion.

## Roadmap (Later Phases)

- **Phase 3**: Opt-in background removal (rembg), opt-in vision-assisted tagging with user confirmation, Open-Meteo weather integration, and AI ranking evaluated against the rule-based baseline.
- **Phase 4**: Potential purchase compatibility checks and restyling, repair, swap, or donation suggestions for neglected pieces.
