# AI Wardrobe — Implementation Plan

## Product summary
A personal AI wardrobe takes a user's clothes as input and suggests useful outfit combinations. The goal is to help people get more out of what they own: easy wardrobe entry, contextual suggestions, low-wear resurfacing, and eventually smarter purchase and next-life decisions. Support traditional/fusion clothing and personal comfort, modesty and accessibility preferences.

## Phase 1: Local-first web MVP
Use the existing React + Vite JavaScript scaffold. Build an accessible, responsive closet with add/edit/delete, photo preview, category, color, season, occasion, optional fabric and price, laundry status and free-form tags. Include traditional/fusion categories. Store photos and item records in IndexedDB, handle storage failures and empty states, and keep every tag editable. Do not claim manual tags are AI-generated.

Generate varied outfits from a top and bottom or a one-piece, with optional layers and accessories. Exclude laundry items. Accept occasion, season/weather and comfort constraints; score simple color compatibility, feedback and recency, and explain each result as rule-based. Handle insufficient items and no matches clearly.

Allow saving, liking and disliking outfits and logging wears. Track counts and last-worn dates; surface neglected items and calculate cost per wear only when price and wear count exist. Persist changes locally.

## Later phases
Add a FastAPI service and user-scoped Supabase/Postgres records and private photo storage, with authenticated closet and recommendation APIs. Plan migration from local data. Add opt-in background removal and vision-assisted tags with manual correction. Use Open-Meteo with consent or manual location; keep manual weather entry as fallback. Evaluate optional AI ranking against the rule-based baseline.

Later, compare a potential purchase against owned clothes and suggest restyling, repair, swap or donation for neglected pieces. Treat these as suggestions, never automatic purchases or disposal.

## Validation and delivery
Test item CRUD and persistence, photo/storage errors, laundry exclusion, context constraints, outfit variety and wear counts; cover empty wardrobes, missing fields and mobile/keyboard accessibility. Run the existing build, document setup and limitations, and report what was tested.

Start the basic Phase 1 project in this wardrobe folder, building on the existing scaffold. Ask before installing additional software, creating accounts, using paid services, uploading personal images, deploying, or changing system settings. Leave later phases as roadmap items.