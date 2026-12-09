# km/mi switch and the incline line

Two small site changes from the owner's ideas list (2026-12-08).

## km/mi switch

**Why:** the owner wants the site readable in kilometres as well as miles.

**Decided with the owner:** km is the default. The switch covers the whole site and is fully metric. In km mode:
- distance is shown in km;
- speed in km/h;
- pace per km;
- story miles become story km;
- the weekly chart is in km;
- the run form takes km;
- heights are in metres.

The headset's "run saved, 2.54 mi" message stays in miles.

**Approaches:** one sensible way. Runs stay stored in miles (`distanceMi`) and only display and
entry convert, so the API, the helper and old runs are untouched. Storing km, or both units, was
rejected because it would change the upload format and the stored data for no gain.

**Design (builder's calls):**
- **Switch:** a small "km | mi" switch in the sidebar, visible to everyone (it's a viewing
  preference, not an owner action). Each browser remembers its choice in `localStorage`; the
  default is km (the owner's choice).
- **Avoiding a flash on load:** the page renders in km first and switches after reading
  `localStorage`. A brief flash of km for a browser set to miles is acceptable.
- **One module, `lib/units.ts`, does every conversion:**
  - 1 mi = 1.609344 km and 1 ft = 0.3048 m;
  - pace per km comes from the same seconds and distance;
  - formatters take the unit, so the components don't do arithmetic.
- **Run form:** in km mode its distance field reads "Distance (km)". The entry is converted to
  miles before validation and saving.
  - Validation keeps its 0–100 mile limit. The error names the limit in the current unit
    ("between 0 and 160.9 km").
  - Editing a run shows its distance converted, rounded to 2 decimals. Saving an unchanged
    field doesn't change the stored miles: if the field still holds the value it was given, the
    original miles are kept.
- **Height chart:** its labels follow the unit, and so do its hover readout and the run's climb
  tiles.
- **Out of scope:** the in-game message, the helper, the upload format and the API.

## Incline line on the Height chart

**Why:** the owner wants to see the treadmill's incline beside Skyrim's terrain at the same
moments (the ideas list points at a screenshot of the Height chart).

**Decided with the owner:** an incline overlay on the Height chart, in a different colour, lined
up with the height at corresponding moments.

**Approaches:** one sensible way. The incline is already stored with each tracked run
(`series.inclinePct`, one value per 5 s step from belt start), so this is drawing only.
- A second chart was rejected: the point is to compare the two at the same moment.
- Colouring the height line by incline was rejected as hard to read.

**Design (builder's calls):**
- **The line:** a blue stepped line (each incline value is held for its step, as the treadmill
  changes incline in steps), with its own 0%–max% scale labelled on the right. The height keeps
  its gold area and its left scale.
- **Legend:** a small key in the chart header, "— height — incline".
- **Shared clock:** both lines use seconds from belt start.
  - The x-axis runs from belt start (0) to the later of the last height point and the series' end.
  - The height is drawn where the game recorded it.
  - The "0 min" and end labels follow that span.
- **Hover:** the readout adds the incline at that moment: "12:40 · 612 ft · 7.5%".
- **No line:** when the series' incline never goes above 0 (or there's no series), the chart is
  drawn as today.
- **Data:** the chart gets `detail.series` alongside `detail.heightProfile`. Nothing new is
  stored and no Redraw is needed.
