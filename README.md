# OHM Coastline Editor

Web editor for `natural=coastline` in OpenHistoricalMap. It shows which coastlines are wrong, helps you fix them and uploads the fix to OHM. When you join, split or delete ways, their `boundary` relation memberships move with them.

## Run

```bash
npm install
cp .env.example .env.local   # set VITE_OAUTH_CLIENT_ID
npm run dev                  # http://127.0.0.1:5173
npm test
```

It works with production OHM only: every upload is a real changeset.

OAuth app: create it at `https://www.openhistoricalmap.org/oauth2/applications` with these settings:

- not confidential;
- scopes `read_prefs` and `write_api`;
- redirect URIs `http://127.0.0.1:5173/` and the deployed URL.

Local data: copy the PMTiles file to `public/dev-coastline-ohm.pmtiles` and set `VITE_PMTILES_URL=http://127.0.0.1:5173/dev-coastline-ohm.pmtiles`.

## Deploy (Cloudflare Pages)

```bash
npx wrangler login
npm run deploy:preview   # preview.ohm-coastline-editor.pages.dev
npm run deploy           # ohm-coastline-editor.pages.dev
```

GitHub Actions deploys `main` to production and each PR to a preview URL. It needs these repo settings:

- secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
- variable `VITE_OAUTH_CLIENT_ID`;
- variable `VITE_MARKS_URL` (optional): URL of the shared done / ignored marks worker, see `worker/README.md`.

## Use

- **Load**: from zoom 12, the coastlines and boundaries in view load by themselves (a bar on top shows the progress). Colors: green ok, red error, yellow warning. The green band marks the land side (left of the line) and the blue band the water side (right).
- **Draw**: **Line** (`1`) or **Area** (`2`) in the toolbar. Click to add points and Enter to finish. New ways get `natural=coastline`.
- **Edit**: right click a way, a node or the empty map to open the action menu. You can drag nodes, add nodes on a segment, and edit tags in the Selection tab. Deleting a coastline that is in a boundary relation keeps the way as the boundary line and removes only `natural=coastline`. Before you change the shape of a coastline that is also a boundary line, the editor asks to separate it (**Separate and edit**): the coastline gets its own way and nodes, and the boundaries stay as they are. This also keeps the upload fast, because big relations do not change.
- **Layers**: land colors or satellite imagery. The satellite choices are Esri, Bing, Esri Wayback (by date) and Sentinel-2 (by year). "Photo here" shows the capture date.
- **Time filter** (bottom of the map): pick a year to see only the coastlines, land, water and OHM layers of that year, like the OHM time slider. **All dates** shows everything. The land / water preview uses the coast of that year.
- **Issues tab**: a queue of problems, with filters and an ignore list.
- **Changes tab**: review the changes and upload them in one changeset, or **Discard all**.

Edits are saved in the browser (IndexedDB), so a reload keeps them until you upload. Undo history is lost on reload.

## Shortcuts

| Key | Action |
|---|---|
| `1` / `2` | draw line / area |
| `B` | make boundary / coastline |
| `Shift+B` | separate the coastline from the boundary (own nodes) |
| `L` | remove loops |
| `S` | simplify (remove zigzag nodes; zoom out to remove more) |
| `Shift+S` | smooth (round the corners of a staircase shape) |
| `R` | redraw from the selected node |
| `A` | continue line |
| `M` | move the selected way(s) or node; click to put it down |
| `V` | reverse |
| `X` | split at node |
| `C` | join |
| `D` | delete node / way |
| `Shift+D` | disconnect |
| `F` | follow chain |
| `Ctrl+C` / `Ctrl+V` | copy / paste tags |
| `Ctrl+Shift+C` / `Ctrl+X` | copy / cut relations |
| `Shift+drag` | merge nodes in a box |
| `Ctrl+Z` / `Ctrl+Shift+Z` | undo / redo |
| `Esc` | cancel / clear selection |

## Code

| Path | Job |
|---|---|
| `src/osm/` | graph, validation, edit operations, osmChange (no React, Vitest tests) |
| `src/api/` | OAuth 2.0 PKCE, OSM API, Overpass |
| `src/store.ts` | app state, history, loading, upload |
| `src/map/`, `src/ui/` | MapLibre map and React panels |

## Known limits

- An upload conflict (409) shows an error; there is no automatic rebase.
- Closed ways can not be split.

## History

The editor started in [Rub21/coastline-editor](https://github.com/Rub21/coastline-editor), where I keep running experiments with more AI features.

The data the editor reads (`coastline-ohm.pmtiles` and the issues) comes from [ohm-coastline-processor](https://github.com/OpenHistoricalMap/ohm-coastline-processor).
