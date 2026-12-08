# Skyrim Runner

A run log for treadmill runs taken through Skyrim VR. Each run goes from town to town
(two stops or more), and its route is drawn along the printed roads of the in-game
"Province of Skyrim" paper map, with the towns' own map icons as markers. Alongside the map: totals, miles
per week, holds visited, and "Skyrim miles" (how far the route would be on the
province's roads).

Anyone with the link can look. Only the owner, signed in with a passphrase, can log,
edit or delete runs.

## Run it locally

```bash
npm install
cp .env.example .env.local     # then fill in ADMIN_PASSPHRASE and SESSION_SECRET
npm run dev                    # http://localhost:3000
```

- `ADMIN_PASSPHRASE`: what you type to sign in, at least 12 characters.
- `SESSION_SECRET`: a random string that signs the owner cookie. Generate one with
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- Leave the Redis variables empty and runs are saved to `data/runs.json` (git-ignored).
  Set `RUNS_FILE` to keep them somewhere else.

Signing in is hidden from visitors:

- **On a computer:** there's no sign-in control. Type your passphrase anywhere on the page
  (not in a text box). It's tried when you stop typing for a moment, or press Enter. Nothing
  appears while you type, and a wrong passphrase does nothing.
- **On a phone or tablet:** tap the faint Winterhold crest at the bottom of the sidebar to open a
  passphrase field.

A signed-in browser stays signed in for a year; **Sign out** is at the bottom of the sidebar. **+ Log Run** opens the run form in the sidebar. Click town icons
on the map to add stops in order; the route previews as you go.

```bash
npm test         # unit and API tests (Vitest)
npm run lint
npm run build
```

## Deploy to Vercel

1. Import the repository as a Vercel project.
2. In the project, open **Storage**, add **Upstash Redis** (Marketplace) and connect it
   to the project. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
   (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` work too.)
3. Under **Settings → Environment Variables**, add `ADMIN_PASSPHRASE` and `SESSION_SECRET`.
4. Deploy, or redeploy if the project already built.

Without a database on Vercel, the runs API answers `503 Database not configured`
rather than writing to Vercel's temporary disk. If `ADMIN_PASSPHRASE` is missing or shorter than 12
characters, or `SESSION_SECRET` is missing, sign-in answers `500 Owner login not configured`.

## How it works

| Piece | Where |
|---|---|
| Map image (2048×1536), shown with Leaflet `CRS.Simple` | `public/skyrim-world-map.jpg`, `components/map/` |
| Places: icon box and center in image pixels | `lib/places.json` |
| Town icons cut out of the map, layered above the routes | `public/icons/*.png` |
| Road network: places, junctions, and traced road polylines | `lib/road-network.json` |
| Shortest road route through the stops (Dijkstra) | `lib/routing.ts` |
| Skyrim miles: one miles-per-pixel factor fitted to 36 known capital-to-capital road distances | `lib/skyrim-miles.ts` |
| Totals, holds visited, miles per week | `lib/stats.ts` |
| Run validation (shared by the form and the API) | `lib/run-validation.ts` |
| API: `GET/POST /api/runs`, `PUT/DELETE /api/runs/:id`, `POST /api/login`, `POST /api/logout`, `GET /api/session` | `app/api/` |
| Storage: Upstash Redis hash `runs`, or a JSON file locally | `lib/server/run-store*.ts` |

Stops are the 9 hold capitals and 6 towns that have a printed icon and a printed road. Ivarstead
has an icon but no road reaches it on this map, so it isn't offered as a stop (adding it would
mean drawing a route line off the printed roads).

Run dates are stored as calendar days (`YYYY-MM-DD`) and shown as written, never shifted by
time zone.

## Re-tracing roads or icons

The road lines and icon cut-outs are generated from the map image by two Python scripts
(Python 3 with Pillow, NumPy and SciPy: `pip install pillow numpy scipy`).

**Roads.** `scripts/road-hints.json` lists junctions (`j-…` nodes, in image pixels) and
the road edges between places and junctions, each with a few hint points along the
printed road. The tracer builds a mask of the printed roads, snaps each hint onto it,
and follows the road between consecutive points.

```bash
python scripts/trace_roads.py --preview roads-preview.png   # writes lib/road-network.json
npm test                                                     # checks every place is connected
```

Open the preview and check that every line sits on its road. If a line takes a shortcut
or a side road, add or move a hint point on that edge and run it again.

**Icons.** Each place's `box` in `lib/places.json` is the icon's bounding box on the map.
After changing a box:

```bash
python scripts/extract_icons.py --check icons-sheet.png      # writes public/icons/<id>.png
```

The sheet shows every cut-out on magenta, so you can spot clipped edges or leftover
parchment.

**Re-extracting map markers.** `lib/game-markers.json` holds each place's in-game map-marker
position, read offline from the game's `.esm` files (Python 3, standard library only). The
capitals' markers come from their city worldspaces; places are matched by exact name.

```bash
python -I scripts/extract_map_markers.py --data "X:/Program Files (x86)/Steam/steamapps/common/SkyrimVR/Data"
```

It should print `15/15 places matched`. Nothing in the game folder is modified.

## Credits

The map art is the paper map from *The Elder Scrolls V: Skyrim* (Bethesda Softworks).
The image comes from UESP. Capital-to-capital road distances come from a fan
compilation of in-game travel distances. This is a personal, non-commercial fan project.
