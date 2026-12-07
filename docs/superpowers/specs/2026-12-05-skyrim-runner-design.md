# Skyrim Runner — Design

Date: 2026-12-05
Status: draft, awaiting approval

## Intent

Ryan runs on a treadmill while traveling Skyrim VR from city to city. He wants a
public website that logs each run two ways, with equal weight: the route drawn on a
Skyrim map, and the training numbers (time, distance, speed and so on). Anyone can
look; only Ryan can add, edit or delete runs.

## Goals

- **Log a run** with: date, an ordered list of stops (2 or more places, e.g. Whiterun →
  Riverwood → Helgen), duration, distance, incline, calories, average heart rate, notes.
  Speed and pace are worked out from distance and duration, not typed in.
- **Draw each run along the roads.** Between each pair of consecutive stops, the app
  finds the shortest road path and draws it on the map.
- **Show every run on the map at once**, each in its own color, newest most prominent,
  with a per-run show/hide toggle.
- **Stats panel** next to the map: total runs, distance, time, average pace; miles per
  week chart; holds visited (of 9); total "Skyrim miles" traveled.
- **"Skyrim miles"**: each run's in-game road distance, scaled from the 36
  capital-to-capital road distances in the travel-times post
  (loremaster-lavellan.tumblr.com/post/687267530200481792).
- **Public view, owner-only writes**, hosted on Vercel.
- Owner can edit and delete runs.

## Non-goals

- Accounts for anyone but Ryan.
- Treadmill, heart-rate-strap or game integration: everything is typed in.
- Off-road routes and runs that end mid-road (not how Ryan runs).
- A tool for placing cities and roads in the app, and zoom/resolution optimization
  ("no need for optimization"). Coordinates are placed by hand in code.

## Anti-goals

- Routes that visibly cut across mountains or water instead of following roads.
- Ryan locking himself out of adding runs (e.g. because his IP changed).
- Anyone else being able to add or change runs.

## Constraints

- Builds on what's here: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4,
  shadcn/ui, Leaflet + react-leaflet with `CRS.Simple` and a static image overlay, and
  the Skyrim theme already in `app/globals.css` / `app/layout.tsx` (gold on near-black,
  Cinzel headings, IM Fell English body).
- **Base map: option C**, the "Province of Skyrim" paper map from UESP
  (en.uesp.net/wiki/File:SR-map-Skyrim.jpg, 2048×1536): the same art as the 1200×857
  map already in `public/`, larger and with its fold texture and full margins. UESP
  refuses automated downloads, so Ryan saves it as `public/skyrim-world-map.jpg`
  himself. All place and road coordinates are pixel positions on that image.
- Leaflet must not render on the server (`next/dynamic` with `ssr: false`).
- Units: miles and mph.

## Approaches considered

**Routing**
- **Road network + shortest path (chosen).** Places and road junctions are nodes; each
  road segment is an edge carrying the polyline points that trace the road on the image.
  Dijkstra on polyline length gives the path between any two places; a multi-stop run
  joins the paths for each consecutive pair. Any pair works, and fixing one road fixes
  every run that uses it.
- Hand-made route per city pair (what the earlier session started, 8 routes) — rejected:
  15+ places means 100+ pairs to draw, and gaps fall back to straight lines.
- Straight lines between stops — rejected: doesn't look like traveling the roads.

**Storage**
- **Upstash Redis via Vercel's marketplace (chosen).** Free tier, one-click setup that
  injects env vars, no schema. Runs are a few hundred small records at most.
- Neon Postgres — works, but more setup than this needs.
- Browser localStorage — rejected: a public site needs one shared copy of the data.

**Owner-only writes**
- **Passphrase → long-lived signed cookie (chosen).** Ryan enters a passphrase once per
  device (PC, phone); the server sets an httpOnly cookie signed with a secret, valid one
  year. Works from any network.
- IP allowlist (Ryan's first idea) — rejected: home IPs change and a phone on cellular
  has a different IP, so it would lock him out.
- A full auth provider (Clerk, NextAuth) — overkill for one user.

## Design

### Data

```ts
type Place = { id: string; name: string; kind: "capital" | "town"; x: number; y: number };
type RoadEdge = { a: string; b: string; points: [number, number][] }; // a/b: node ids; points include both ends
type RoadNode = { id: string; x: number; y: number };                 // places + bare junctions

type Run = {
  id: string;
  date: string;          // YYYY-MM-DD
  stops: string[];       // place ids, length >= 2
  durationSec: number;
  distanceMi: number;
  inclinePct?: number;
  calories?: number;
  avgHr?: number;
  notes?: string;
  color: string;         // hex, auto-assigned from the palette, changeable
  createdAt: string;     // ISO timestamp
};
```

Route geometry, speed, pace and Skyrim miles are derived when displayed, never stored.

### Places and their icons

Every place that has an icon printed on the map: the 9 hold capitals with their hold
emblems (Whiterun, Solitude, Windhelm, Markarth, Riften, Falkreath, Morthal, Dawnstar,
Winterhold) and the 7 towns with house icons (Riverwood, Helgen, Ivarstead, Rorikstead,
Dragon Bridge, Karthwasten, Shor's Stone). Places with no printed icon (High Hrothgar,
Kynesgrove) are left out.

**No dots or diamonds on the map.** The printed icons are the markers: each gets an
invisible clickable area over its icon, a name on hover, and a soft gold glow ring when
it's a stop on a visible run or selected. A place's x/y is the center of its printed
icon.

The road network follows the main roads printed on the map, using the GameBanshee
reference map Ryan shared as a guide to which places connect (not as the base map).

### Route accuracy: lines must sit on the printed roads

Road polylines are traced from the map image itself, not eyeballed:

1. For each road segment, hand-place a few hint points on the printed road.
2. An offline script (Python, numpy) builds a cost map where dark road-line pixels are
   cheap and everything else is expensive, then finds the cheapest pixel path between
   consecutive hint points, so the path follows the printed line exactly.
3. Simplify each path (Douglas–Peucker, ~1px tolerance) and write the network to
   `lib/road-network.json`.
4. Render every segment over the map and check zoomed crops by eye. Rivers and
   mountain strokes are also dark, so hint points go wherever the road runs next to one.

Acceptance: at normal zoom, no route line visibly leaves its printed road.

### Skyrim miles

Fit one miles-per-pixel factor by least squares: for each of the 36 capital pairs in the
travel-times post, compare the post's road miles with the network's shortest-path
length in pixels. A run's Skyrim miles = its route length in pixels × factor.

### Server

- `GET /api/runs` — public, returns all runs.
- `POST /api/runs`, `PUT /api/runs/[id]`, `DELETE /api/runs/[id]` — require the owner
  cookie; validate stops exist and are connected, numbers are positive.
- `POST /api/login` `{ passphrase }` — compares against `ADMIN_PASSPHRASE`; on match sets
  an httpOnly, secure, SameSite=Lax cookie holding an HMAC (with `SESSION_SECRET`) of a
  fixed payload plus expiry. `POST /api/logout` clears it.
- Storage interface with two backends: Upstash Redis when its env vars are present,
  otherwise a local JSON file (`data/runs.json`, gitignored) so the app runs locally
  without any setup.

### Screen

As in the mockup (but with the printed icons as markers): header (title, headline totals, "Log Run" button shown only
when signed in); map filling the left; sidebar on the right with stat tiles, miles per
week chart, and the run list (color swatch, stops, date, distance, time, speed, show/hide
toggle, edit/delete when signed in). On a phone-width screen the sidebar stacks under
the map. "Log Run" swaps the sidebar for a run form (not a modal, so the map stays
usable): stops as an ordered list of place pickers with "+ stop", where clicking an icon
on the map also adds it as the next stop and the route previews live on the map; the
other fields; and live readouts of speed, pace and Skyrim miles. Signing in is a small
"Owner" link at the bottom of the sidebar that opens a passphrase field.

Icons sit above route lines: each place's printed icon is cut out of the map image
(background made transparent) and layered over the routes, so a route runs into a town
and out the other side under its icon rather than across it. Route colors are picked
for contrast on parchment (dark, saturated), each with a light halo.

## Left to the builder

- Hint point and junction placement for each road segment (method fixed above).
- Chart rendering (plain SVG or a small library) and the run color palette (reuse
  `lib/run-colors.ts`).
- Replacing the earlier session's partial files (`lib/skyrim-data.ts`, `lib/types.ts`,
  `app/page.tsx` imports of components that don't exist yet).
