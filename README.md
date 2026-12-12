# Skyrim Runner

A run log for treadmill runs taken through Skyrim VR.
A run is either logged by hand as a trip from town to town (two stops or more) or tracked in the game, where it is the path you actually ran.
Runs are drawn on the world itself seen from above (see "The map"): a logged run along the game's roads, a tracked run where it went, with the towns' icons from the in-game "Province of Skyrim" paper map as markers.
Alongside the map: totals, miles per week and holds visited.
A km | mi switch at the top of the sidebar picks the units (km by default), and a sun and a moon over the map show it by day or by night; each browser remembers its choices.
Runs are stored in miles either way.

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
- Leave `DATABASE_URL` empty and runs are saved to `data/runs.json` (git-ignored).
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
2. In the project, open **Storage** and connect **Neon** from the Vercel Marketplace. That sets
   `DATABASE_URL`; the tables are created on first use.
3. Under **Settings → Environment Variables**, add `ADMIN_PASSPHRASE` and `SESSION_SECRET`.
4. Deploy, or redeploy if the project already built.

Without a database on Vercel, the runs API answers `503 Database not configured`
rather than writing to Vercel's temporary disk. If `ADMIN_PASSPHRASE` is missing or shorter than 12
characters, or `SESSION_SECRET` is missing, sign-in answers `500 Owner login not configured`.

## The map

The map is UESP's overhead render of the game world.
A sun and a moon over its top-right corner show it by day or by night; each browser remembers the choice.

It is laid out in game units, so everything on it sits where it is in the game:

- A tracked run is drawn along the path it recorded, with no road matching, fights included: a chase is drawn where it went.
  Each fight's crossed swords sit where the fight ended.
- Towns are drawn at their in-game map markers, using the paper map's icons.
- A run logged by hand, and the run form's preview, follow the route through its stops along the game's own roads (`lib/road-network-game.json`, see "Roads in game units" below).
- A tracked run stored before runs kept their recorded path isn't drawn until the owner clicks **Redraw tracked runs**.

**The tiles.** Each of UESP's renders, day and night, comes as 120 PNGs (`overhead_<cx>_<cy>.png`, each 4500×4500 px covering 9×9 game cells, centred on cell `cx, cy`), about 4 GB.
`scripts/build_satellite.py` pastes them into one 54000×45000 px canvas (8.192 game units per pixel) and cuts it into 512 px WebP tiles, zoom 0 being full resolution: about 12,500 files and 0.4 GB.
It needs Pillow and NumPy, and about 13 GB of memory.

Both lights are on the same grid, so they share one frame, `lib/satellite-view.json`; the script says so if a build would change it.

```bash
python scripts/build_satellite.py --source ~/Downloads/Skyrim-Day                                         # writes scripts/.cache/satellite/
python scripts/build_satellite.py --source ~/Downloads/Skyrim-Night --out scripts/.cache/satellite-night  # writes scripts/.cache/satellite-night/
```

**Hosting.** The tiles are too big for the repository and the Vercel build, so they are served on their own from Cloudflare Pages, which is free (no card needed) and doesn't charge for traffic.
Its free plan allows 20,000 files per site, which is why the tiles are 512 px rather than 256, and why each light (about 12,500 files) has a site of its own.
The site reads them from `TILES_URLS` in `lib/base-map.ts`: `https://skyrim-satellite.pages.dev` by day and `https://skyrim-satellite-night.pages.dev` by night, the Pages projects these steps create; if a project gets another name, change its line to match.

Wrangler needs Node 22.12 or later (`nvm use 22` switches only the shell it runs in).
Run it from an empty folder, not the repository: in a Next.js project, `pages project create` turns into a migration of the whole app to Cloudflare Workers, editing `package.json` and `next.config.ts`.
`--force` keeps project creation on Pages; it is needed only there, once per project.
With a free Cloudflare account:

```bash
cd "$(mktemp -d)"
npx wrangler login
npx wrangler pages project create skyrim-satellite --production-branch main --force
npx wrangler pages deploy ~/code/skyrim-runner/scripts/.cache/satellite --project-name skyrim-satellite --branch main
npx wrangler pages project create skyrim-satellite-night --production-branch main --force
npx wrangler pages deploy ~/code/skyrim-runner/scripts/.cache/satellite-night --project-name skyrim-satellite-night --branch main
```

To try new tiles locally before deploying them, serve the folder and change its line in `TILES_URLS` to the local server's address for the time being (for example `http://localhost:8787`).
Use a server that copes with a browser's burst of tile requests (Python's `http.server` drops some, leaving black squares):

```bash
npx http-server scripts/.cache/satellite -p 8787
```

## Tracked runs

A tracked run is uploaded by a helper on the PC instead of being typed in. It carries the
path you walked in-game, its fights, and speed and incline over time. The map draws the
path and a crossed-swords marker at each fight, and the run list shows the numbers, the
fights and a speed chart under the selected run. The chart draws the treadmill speed
smoothed over 35 seconds (hovering shows the real reading at that moment), and the incline
as steps beside it when it ever rose above 0. The owner can edit only its notes and color.

Clicking a run's line on the map selects it, as clicking it in the run list does (again to
deselect), and the sidebar scrolls to its row. Hovering a line draws it at full strength and
wider; on a tracked run a dot in its color follows the pointer along the path, saying when the
run passed there, from the recorded track, with the treadmill's speed and incline then ("At
14:44 · 8.0 km/h · 2.5%"), a line for each time where it went by more than once. When that
run's speed chart is open in the sidebar, the chart marks each of those times with a line.
Following a line across or along another, the one followed stays highlighted while the pointer
is on it, though the other is drawn on top, and a click there selects the one highlighted.

A fight's marker sits in the middle of the ground the fight covered, not the middle of its time: on its stretch of path (walked while the belt stood still), at the point nearest the middle of that stretch's x and y extent. A fight over two belt stops (the belt ran a while between them) is marked in the stop whose stretch reaches widest. With no track while the belt stood still, it sits where the game's last combat in it ended (the track point nearest its end, within 5 s, or where it began if the run went indoors as it ended).
A fight that began off the map has none, and the run list says so.
Runs uploaded before this get it when the owner clicks "Redraw tracked runs".

A fight is the belt stopped for combat with a kill: getting off to swing a weight. It runs
from the belt stopping to it starting again, around the game's combat; a stop holding two of
the game's fights is one fight, and one of the game's fights across two stops makes them one.
A kill made while the belt kept moving throughout is no fight, and its kills and hits aren't
counted. A run's Run time is the treadmill's (its clock stops whenever the belt stops), its
Fight time the seconds the belt stood still in fights, and its Total time the two together.
Pace and average speed use the run time alone, since a fight covers no distance.

The belt's other stops, with no fight in them, are pauses. Times within a run (the fight list,
the speed chart and the map's hover) are on the run clock, which skips them, so the end of a
run comes at about its Total time. Runs uploaded before this change get it when the owner
clicks "Redraw tracked runs".

Where the path moved while the belt stood still (off the treadmill, mostly fighting), the
line is drawn in a darker shade of the run's color (OKLCH lightness 0.12 lower, the hue kept),
edged in solid parchment so it stands out even on a dark run. Runs uploaded before this get it
when the owner clicks "Redraw tracked runs".

- `UPLOAD_TOKEN`: the key the helper sends, at least 32 characters. Generate one with
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set it in
  Vercel under **Settings -> Environment Variables** (and in `.env.local` to try it locally),
  and put the same value in the helper's `config.ini` as `upload_key`.
- `PUT /api/tracked-runs/:id` uploads a run. Send `Authorization: Bearer <UPLOAD_TOKEN>`; the id
  is a lowercase UUID v4 chosen by the helper, so uploading the same id again replaces the run
  rather than adding a second one. `fixtures/tracked-run.sample.json` is a sample body.
- `GET /api/runs/:id/detail` returns the heavy data for one run (path points, fights, the
  speed and incline series, and a height profile the page no longer draws). `GET /api/runs`
  stays small and leaves it out.
- `POST /api/tracked-runs/rederive` (owner only) redraws every tracked run from its stored
  detail, so a better map calibration or line drawing applies to old runs, keeping each run's notes
  and colour. It answers `{ "updated": n, "skipped": [ids with no detail] }`. Signed in as owner,
  the **Redraw tracked runs** link at the foot of the sidebar calls it and reloads the list.
- The body format and its limits are in `docs/superpowers/plans/2026-12-07-tracker-formats.md`
  (section 4).

```bash
curl -X PUT http://localhost:3000/api/tracked-runs/<uuid> \n  -H "Authorization: Bearer $UPLOAD_TOKEN" \n  -H "Content-Type: application/json" \n  --data-binary @fixtures/tracked-run.sample.json
```

**Story miles.** A tracked run still stores story miles (`storyMi`): the length of the path
carried onto the paper map's frame (map units), times a miles-per-unit factor fitted to quoted road distances
between the cities, so how far the trip would be on the province's roads. The site doesn't
show them. The
path is placed on the map using the markers in `lib/game-markers.json`; see "Re-extracting
map markers" under "Re-tracing roads or icons" below to regenerate them.

## How it works

| Piece | Where |
|---|---|
| The map: UESP's overhead render as WebP tiles hosted apart (only what's on screen loads), shown with Leaflet `CRS.Simple` in game units, by day or by night | `scripts/build_satellite.py`, `lib/satellite-view.json`, `lib/base-map.ts`, `lib/map-light.ts`, `components/map/` |
| Map units: places and the paper roads are measured in pixels of the 2048×1536 UESP map; the game-to-map fit joins them to game units | `lib/places.ts`, `lib/game-map.ts` |
| Places: icon box and center in map units | `lib/places.json` |
| Town icons cut out of the map art, layered above the routes | `public/icons/*.webp` |
| Road network: places, junctions, and traced road polylines | `lib/road-network.json` |
| The same roads in game units, along the game's own roads | `lib/road-network-game.json`, `scripts/trace_game_roads.py` |
| Shortest road route through the stops (Dijkstra); where two roads leave a junction or town together, a route passing through turns where they part instead of going up the shared stretch and back | `lib/routing.ts` |
| Story miles (stored with tracked runs, not shown): one miles-per-pixel factor fitted to 36 known capital-to-capital road distances | `lib/skyrim-miles.ts` |
| Totals, holds visited, miles per week | `lib/stats.ts` |
| Run validation (shared by the form and the API) | `lib/run-validation.ts` |
| API: `GET/POST /api/runs`, `PUT/DELETE /api/runs/:id`, `GET /api/runs/:id/detail`, `PUT /api/tracked-runs/:id`, `POST /api/tracked-runs/rederive`, `POST /api/login`, `POST /api/logout`, `GET /api/session` | `app/api/` |
| Storage: Postgres (Neon) tables `runs` and `run_details`, or a JSON file locally | `lib/server/run-store*.ts` |

Stops are the 9 hold capitals and 7 towns that have a printed icon.
No road reaches Ivarstead on this map, so its roads (south to the Helgen-Riften road, north to the Darkwater road) follow the in-game roads instead; see "Roads the map doesn't print".

Run dates are stored as calendar days (`YYYY-MM-DD`) and shown as written, never shifted by
time zone.

## Re-tracing roads or icons

The road lines and icon cut-outs are generated by Python scripts (Python 3 with
Pillow, NumPy and SciPy: `pip install pillow numpy scipy`).

**Map canvas.** Coordinates are in map units: pixels of `scripts/data/uesp-skyrim-map.jpg`
(2048×1536), the map everything was measured on. The icons are cut from a sharper copy of the same
map, `scripts/data/skyrim-map-wallpaper.jpg` (5000×2812), cropped and warped slightly
differently. `register_map.py` matches the two (about a thousand patch matches, good to a
fraction of a pixel); `build_map.py` warps the art onto map units at 2.25 pixels per unit, the
canvas the icons are cut from.

```bash
python scripts/register_map.py   # writes scripts/data/map-registration.json (a few minutes)
python scripts/build_map.py      # writes scripts/.cache/map-canvas.png
```

**Roads.** `scripts/road-hints.json` lists junctions (`j-…` nodes, in map units) and
the road edges between places and junctions, each with a few hint points along the
printed road. The tracer builds a mask of the printed roads on the UESP map, snaps each hint onto it,
and follows the road between consecutive points.

```bash
python scripts/trace_roads.py --preview roads-preview.png   # writes lib/road-network.json
npm test                                                     # checks every place is connected
```

Open the preview and check that every line sits on its road. If a line takes a shortcut
or a side road, add or move a hint point on that edge and run it again.

**Roads the map doesn't print.** An edge marked `"printed": false` (Ivarstead's roads) isn't traced: its line runs straight through its hint points.
Ivarstead's north road and its two branches come from roads traced in red on a screenshot of an in-game map.
The screenshot was registered to game coordinates by its town pins (Riverwood, Helgen, Ivarstead, all within a pixel of one north-up scale), and each red line was carried onto this map by the game-to-map fit (`lib/game-map.ts`).
A smooth warp then moved each line's ends onto the printed roads it meets, by at most about 15 map units.
The lines were then smoothed along their length (Gaussian, sigma 10 map units, ends pinned), since the in-game switchbacks are too small for this map's scale and would only zigzag.
The south road, from Ivarstead to the Helgen-Riften road, was drawn by hand on this map so it passes clear of the town's label.
Where a traced road is one the map prints, the printed road is kept.
A junction that only unprinted roads meet (`j-ivar-n`) isn't snapped onto the map's ink.

**Roads in game units.** `lib/road-network-game.json` has the same nodes and edges as `lib/road-network.json`, in the same order, each edge following its road as it runs in the game.
The map draws logged runs on it.
`scripts/trace_game_roads.py` reads the game's `.esm` files (offline, like the map markers below; Python 3 with NumPy and SciPy) for what counts as road: the road pieces laid along the game's roads, bridges, terrain painted with the path textures, and long thin strips of the default dirt texture (some mountain roads, like the pass east of Helgen, are painted with it).
Each edge is the cheapest way between its ends over those, staying near where the paper map draws the road; places sit at their map markers and each junction where its roads part (where the game has two forks for one paper junction, at one of them).
Most road pieces are turned along their road, so a step from one piece to the next costs more the more it runs across the road there, or the more pieces of the road it skips: the way keeps to every bend and hairpin instead of cutting across them.
Where the game has no road at all (the pass by Labyrinthian), the edge follows the paper's road carried into game units.
It takes a few minutes.

```bash
python -I scripts/trace_game_roads.py --data "X:/Program Files (x86)/Steam/steamapps/common/SkyrimVR/Data"
npm test   # checks it has the paper network's nodes and edges
```

It prints each edge's length, how much of it runs on road pieces, trails, dirt strips or the paper's line, and its longest jump between them.
Re-run it after changing `lib/road-network.json`.

**Icons.** Each place's `box` in `lib/places.json` is the icon's bounding box, in map units.
The icons are cut from the canvas `build_map.py` writes, so run that first. After changing a box:

```bash
python scripts/extract_icons.py --check icons-sheet.png      # writes public/icons/<id>.webp
```

The sheet shows every cut-out on magenta, so you can spot clipped edges or leftover
parchment.

**Re-extracting map markers.** `lib/game-markers.json` holds the in-game position of every named map marker, read offline from the game's `.esm` files (Python 3, standard library only).
The capitals' markers come from their city worldspaces.
The app matches each place to its marker by exact name (`lib/game-map.ts`), so adding a place whose marker is listed needs no re-extraction.

```bash
python -I scripts/extract_map_markers.py --data "X:/Program Files (x86)/Steam/steamapps/common/SkyrimVR/Data"
```

It should print `16/16 places matched`. Nothing in the game folder is modified.

## Credits

The town icons are cut from the paper map of *The Elder Scrolls V: Skyrim* (Bethesda Softworks).
Coordinates were measured on UESP's copy of it; the icons come from a 5000×2812 wallpaper of the same map.
Capital-to-capital road distances come from a fan compilation of in-game travel distances.
This is a personal, non-commercial fan project.
The map is UESP's overhead render of Skyrim ([UESP](https://en.uesp.net/wiki/Skyrim:Maps), [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/)), credited on the map.
