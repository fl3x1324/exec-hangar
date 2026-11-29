# Item catalogue test: findings (2026-11-29)

Goal: check that we can build an org-bank item catalogue mapping
**class name → display name → category → good-looking image** for commodities,
FPS gear, ship weapons and components.

Tested against LIVE build 13220821 (`Data.p4k`, 163 GB, 1,399,137 entries) and
the Star Citizen Wiki API (12,793 items, 206 commodities).

## Verdict

Feasible, with a two-source catalogue:

| Need | Source | Coverage |
|---|---|---|
| Class name, display name, category | Wiki API `/api/items` (`class_name`, `classification`, `type`, `size`, `grade`, `manufacturer`) | 11 of 11 class names taken from real Game.log lines matched |
| Item images | Wiki API `images[].thumbnail_url` (600 px WebP) | FPS armor 97%, clothing 96%, FPS weapons 79%, magazines/attachments 70%, consumables 67%, ship weapons 79%, power plants/coolers/shields/QDs 86–96%, missiles 46% |
| Commodity icons | Game files: `Data/UI/Textures/Vector/General/Items/Inv_Icon_*.svg` | 54 of 200 commodities matched by name, ~55 SVGs in total |
| Category icons (chips, fallbacks) | Game files: same folder, `Inv_filter_Icons_*.svg`, `inv_filter_icon_*.svg` | ammo, armor, clothing, commodities, container, sustenance, undersuits, utilities, vehicle parts, vehicles, weapons, metals, minerals, gas, organics, synthetics, liquids, nonmetals |
| Ship icons | Game files: `Data/UI/Textures/EA/VehicleIcons/*.dds` (1024 px top-down silhouettes) | 98 ships |
| Official names (cross-check) | Game files: `Data/Localization/english/global.ini` | all |

The categories with poor image coverage (fuel tanks, defensive weapons,
armor plates, thrusters, radars: 0–11%) are ship-internal parts that rarely end
up in an org bank. These fall back to the category icon.

## Notable facts

- **Most items have no 2D icon in the game files.** The in-game inventory shows
  3D renders of the item models, and no per-item 2D icon exists for weapons,
  armor or components. Exceptions: a few dozen Arena Commander weapon
  silhouettes (`UI/Textures/EA/LoadoutIcons`), weapon-attachment icons, and some
  shop images for ship weapons (`UI/mobiGlas/assets/TIF/DumpersDepot_items`).
  Per-item art therefore has to come from the wiki.
- **Wiki images are mixed in style.** Some are cutouts and others are in-game
  screenshots, at various aspect ratios. They look fine in a card grid with a
  fixed aspect ratio and `object-fit: cover` on a dark background.
- **The game-file icons are consistent.** They are white pictograms on a
  transparent background, the same set the in-game inventory uses, and work
  well as tinted SVGs.
- **No third-party extractor was needed for UI files.** Data.p4k is a zip64
  archive using Zstandard compression (method 100). Python 3.14's standard
  library reads it, and the UI and localization entries I tried weren't
  encrypted. DDS icons used here are DXT5 with a single mip, except
  weapon-attachment icons, which use split mips (`.dds.1`–`.dds.N`) and need
  merging. The DataCore item database (`Data/Game2.dcb`) was **not** parsed;
  the wiki API already gives us its class/category data.
- The wiki API is public and asks public projects for attribution. Its image
  endpoints are rate-limited (10/min); plain list endpoints worked at one page
  per second.

## Pipeline (implemented: `bun run catalogue`, see `scripts/catalogue.ts`)

Ship silhouettes were left out: ships can't be handed over in-game, so they
aren't bank items. DDS decoding is therefore not needed yet.

1. Fetch `/api/items` and `/api/commodities` (about 65 pages of 200).
2. Map the wiki `classification` to bank categories, e.g. `FPS.Weapon.*` →
   FPS Weapons, `FPS.WeaponAttachment.Magazine` → FPS Ammo, `FPS.Armor.*` →
   Armor, `Ship.Weapon.*` → Ship Weapons, `Ship.Missile.*` → Missiles &
   Ordnance, `Ship.{PowerPlant,Cooler,Shield,QuantumDrive}` → Ship Components.
   Drop internal types such as Seat, SeatAccess, Display and Char_Head_*.
3. Download thumbnails once, resize to about 256 px WebP, and cache them in
   the data volume rather than hotlinking.
4. Extract the commodity, category and ship SVGs/DDS from the local Data.p4k
   (`scripts/catalogue/p4k.ts`).
5. Choose an image in this order: wiki thumbnail, then the game commodity icon,
   then the commodity group or category icon.
6. Write `catalogue.json` stamped with the game build. Ledger rows reference
   `class_name`, which is the same key Game.log uses.

## Open questions

- Commodity name matching needs a small alias table (e.g. raw/ore/refined
  variants should share an icon).
- Licensing: the art is CIG IP, and the wiki media follows the wiki's terms.
  Keep the tool private and non-commercial, and credit CIG and the Star Citizen
  Wiki.
