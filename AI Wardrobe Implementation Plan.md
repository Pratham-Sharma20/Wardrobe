# AI Wardrobe: Implementation Plan

Draft for review

## Product summary

A personal AI wardrobe that helps people get more out of the clothes they already own. It offers easy wardrobe entry, contextual outfit suggestions, resurfacing of neglected items and, later, purchase and next-life advice. It supports traditional and fusion wear, and comfort, modesty and accessibility preferences.

| Phase | Goal | Done when |
| --- | --- | --- |
| 1A | Closet and storage | A user can add, edit, archive, export and restore items |
| 1B | Outfit generator | A user adds 10 items and gets a valid outfit in under 10 minutes |
| 1C | Feedback and wear tracking | Wears, likes and neglected items persist correctly |
| 2 | Accounts and cloud sync | Local data migrates without loss |
| 3 | AI assistance | Tagging and ranking are measured against the baseline |
| 4 | Purchase and next-life advice | Users can check a potential purchase against their closet |

## Phase 1A: Closet and storage

Build on the existing React + Vite JavaScript scaffold as an accessible, responsive web app.

- **Item fields:** photo, category, color, season, occasion, laundry status and free-form tags. Fabric and price are optional.
- **Categories:** tops, bottoms, one-pieces, layers, footwear, accessories, and traditional or fusion pieces such as saree, blouse, kurta, dupatta and lehenga.
- **Actions:** add, edit, archive and delete, with photo preview. Every tag stays editable.
- **Photos:** resize and compress before saving, limit upload size, and show a clear message for unsupported formats such as HEIC.
- **Storage:** IndexedDB, with handling for failures, full storage and empty states.
- **Backup:** export and import all records and photos as one file, because browser storage can be cleared or evicted.

Archive keeps wear history and hides the item from suggestions. Permanent delete asks for confirmation, and saved outfits then show the item as removed.

## Phase 1B: Outfit generator

| Outfit type | Required | Optional |
| --- | --- | --- |
| Separates | Top, bottom | Layer, footwear, accessory |
| One-piece | Dress or jumpsuit | Layer, footwear, accessory |
| Saree | Saree, blouse | Footwear, accessory |
| Kurta | Kurta, bottom | Dupatta, footwear, accessory |
| Lehenga | Lehenga, choli | Dupatta, footwear, accessory |

1. Exclude archived items and items in the laundry.
2. Filter by occasion, season or manually entered weather, and comfort and modesty preferences.
3. Score color: neutrals match anything, and a small editable table defines other pairs.
4. Lower the score of recently worn items and disliked combinations.
5. Return up to five outfits, with no item in more than two when the closet allows it.

Each result explains which rules it met, and is labeled rule-based. If nothing matches, say which piece or constraint is the problem.

## Phase 1C: Feedback and wear tracking

- Save, like and dislike outfits.
- Log wears, with undo for mistakes.
- Track wear count and last-worn date per item.
- Surface items not worn in 30 days, counting from the date added if never worn. Let users change the period.
- Show cost per wear only when a price exists and the wear count is above zero.

## Phase 2: Accounts and cloud sync

- Add a FastAPI service with Supabase Auth, Postgres and private photo storage.
- Restrict every record and photo to its owner, and test that one user cannot read another’s data.
- Add authenticated closet and recommendation APIs.
- Migrate local data through the export format. Keep the local copy until the upload is verified.
- Let users delete their account and all their data.

## Phase 3: AI assistance

- **Background removal:** opt-in, using rembg on the server.
- **Auto-tagging:** opt-in vision model that suggests tags. Users confirm or correct them before saving.
- **Weather:** Open-Meteo with consent or a manually chosen location. Manual entry remains the fallback. Check its terms before any commercial use.
- **AI ranking:** a language model ranks only combinations that already pass the rules. Fall back to rule-based results on failure.
- **Evaluation:** measure tag accuracy on a labeled sample, and compare like rates for AI and rule-based ranking.

Tell users what is sent to outside services, and set a spending limit for paid APIs.

## Phase 4: Purchase and next-life advice

- Upload a photo of a potential purchase.
- Find similar owned items using FashionCLIP embeddings in pgvector.
- Show how many new valid outfits the item would create.
- Suggest restyling, repair, swap or donation for neglected pieces.

These are suggestions only. The app never buys or disposes of anything.

## Testing and delivery

- Use Vitest for logic and React Testing Library for screens.
- Cover item actions, persistence, export and import, and photo and storage errors.
- Cover laundry exclusion, outfit rules, variety, wear counts and undo.
- Check empty wardrobes, missing fields, mobile layout and keyboard access.
- At the end of each phase, run the build and tests, document setup and limitations, and report what was tested.

For impact, test with 10 to 15 people for a few weeks. Track the share of the wardrobe worn, time taken to choose an outfit and purchases skipped.

## Rules for the coding agent

Start with Phase 1A in the wardrobe folder, and finish and verify each step before the next. Ask once before installing the project’s dependencies. Ask before installing other software, creating accounts, using paid services, uploading personal images, deploying or changing system settings.
