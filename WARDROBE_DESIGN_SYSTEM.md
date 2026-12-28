# Wardrobe Design System

Reference-led guidelines for the personal wardrobe app. This is a proposed specification, not an implemented UI. Values below are starting approximations, not measurements of the original.

## Reference and intent
Source: https://in.pinterest.com/pin/953426183649055891/ and creator explanation: https://note.com/tsuru_kawagoe/n/n515969bff418?hl=en

Adapt ORZR's calm, tactile browsing: oversized garments, a receding rail, sparse editorial typography and progressive details. This is a personal closet, not a store; retain clear search, filters, outfits and wear tracking. Use the app's own identity and user photos.

## Foundations
Palette: canvas #E6E5DF, stone surface #D4D3CC, raised surface #F2F1EB, ink #242521, secondary ink #555750, line #A6A79F, error #9B302B. Check contrast; never indicate state with color alone. Avoid saturated accents and heavy shadows.

Type: a neutral sans-serif with light/regular weights. Use tracked uppercase for nav, metadata and short titles, but sentence case for body and forms. Start at 14-16px body, 12-13px labels, 24-32px titles; keep line height 1.4-1.6. Never sacrifice readability for tiny reference labels.

Layout: use a 4/8/16/24/32/48px spacing scale, 1px rules, minimal radii and generous margins. Desktop header: wordmark left, sparse navigation centered, search and menu right. Main area: broad visual stage left and narrow details column right, with index and previous/next controls.

## Closet rail
Run a rail diagonally from large front-left to smaller, higher back-right. Layer transparent garment images by position, scale and stacking order, with a subtle hanger line. Browse left/right; hover or focus pulls an item out slightly; selection brings it forward and updates the right-hand details. The source uses 2D layers, not a required 3D model.

Detail panel: index, item name, small description and aligned metadata rows for category, color, material, season, laundry and last worn; provide Edit, Mark worn and availability actions. Support arbitrary photos without transparent backgrounds via a clean image frame or grid fallback; never require cloud removal.

## Accessories
Place items as a sparse, top-down arrangement on an inset stone-like surface, without heavy cards. Hover/focus gently lifts an item and reveals its name and material; selection opens details and any photo gallery. Offer a conventional list for precise browsing.

## Components and states
Navigation uses quiet text links, a clear active underline and visible keyboard focus. Buttons use restrained rectangular outlines or solid charcoal for the primary action; keep labels explicit. Inputs have clear labels, subtle borders and useful errors. Filters and search remain discoverable. Empty, loading, error and no-results states provide a clear next step, without breaking the calm visual language.

Closet views must support adding, editing and removing items, search and filters, and laundry/availability controls. Outfit and wear-history views can use the same typography, surfaces and rules while prioritizing their own content. Show recommendation reasons and the rule-based nature of the MVP; do not imply AI analysis.

## Responsive, motion and accessibility
On narrow screens, stack the stage and details, simplify the rail to a horizontally browsable sequence or grid and keep search, filters and primary actions visible. Touch targets should be at least 44px; never depend on hover.

Use subtle 180-300ms eased transforms and opacity; respect reduced-motion by removing nonessential movement. Use semantic controls, labeled images, logical focus order, visible 2px focus indicators, keyboard-operable browsing and adequate contrast. Test at mobile and desktop sizes, with keyboard and reduced motion.