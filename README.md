# house-hunt

Thinking about buying a house in Canada or the US? Enter its address and see
what's nearby on a map, with the drive distance and time to the closest of each:

- 🏫 Schools (with ratings in Ontario, from the province's published test results)
- 🛒 Walmart
- 🏛️ Community centres
- 🏬 Plazas (large and small in different colours)
- 🛍️ Shopping malls
- 🥭 Indian grocery stores
- 🛕 Temples
- 🚆 GO train stations (Ontario)
- 🧺 Costco, FreshCo, No Frills and Fortinos
- anything else you add: hospitals, parks, gyms, gurdwaras, bakeries…

Live at https://house-hunt.anshuljhawar.workers.dev. It is free to run: built
on open data and Cloudflare's free plan, with no paid service required.

## How it works

Place data is **built ahead of time from open datasets** and served as static
files, so a search calls no place API and finishes in about a second:

| What | Source | Licence |
|---|---|---|
| Shops, temples, community centres, malls, schools… (Canada and US) | [Overture Maps](https://overturemaps.org) places | CDLA-Permissive-2.0 (Foursquare data Apache-2.0) |
| Plazas, with their size | OpenStreetMap, via Overture's land use layer | ODbL |
| GO train stations | Metrolinx GO Transit GTFS | Metrolinx Open Data |
| School ratings | Ontario Ministry of Education | Open Government Licence – Ontario |

`tools/build_places.py` turns those into about 9 million places in roughly 8,300
map tiles in `public/data/`. Tiles adapt to density, from 1° in empty country
down to 1/64° downtown, which keeps the whole of Canada and the US under the
free plan's 20,000-file limit. A search loads only the tiles around the house,
typically a few hundred KB. Business services, salons and hotels are left out
to keep the data small. Outside Canada and the US the page says so.

Three lookups stay live, and go through the Cloudflare Worker in
`worker/index.js`:

| Lookup | Service | Per address |
|---|---|---|
| Address suggestions while typing | [Photon](https://photon.komoot.io) | a few, cached for a day (Photon sometimes refuses Cloudflare's network; the page then asks it directly) |
| Finding the address | [Nominatim](https://nominatim.org) | 1, cached for 30 days |
| Drive distances (lists are sorted by drive), times and route lines | [OSRM](https://project-osrm.org) | 1–2 for distances plus 1 for route lines, cached for a week |

The Worker sends an identifying User-Agent, caches what each service allows,
limits how often one visitor can call (60 suggestions, 20 route requests and 6
address lookups a minute), and has an off switch per service (`DISABLE` in
`wrangler.jsonc`) in case an operator asks. Google and Foursquare results are
never cached.

### Optional Google keys

- **`GOOGLE_MAPS_KEY`** draws the map with Google Maps instead of OpenStreetMap.
  It is a browser key: restrict it in Google Cloud to the **Maps JavaScript API**
  and your site's addresses, and cap "Map loads per day" (300 a day stays under
  the 10,000 free a month).
- **`GOOGLE_KEY`** adds a "Search Google too" link to each category, for places
  the open data misses. It runs only when clicked. Restrict it to **Places API
  (New)** and cap "SearchTextRequest per day" (150 a day stays under the 5,000
  free a month). Each click costs 1–2 requests.

Without either key the app still works fully, on OpenStreetMap's map.

## Run locally

You need Node.js and Python 3.

```bash
pip install duckdb
```

```bash
python3 tools/build_places.py
```

```bash
npx wrangler dev --port 4317
```

Then open http://localhost:4317. The first command is needed once; the build
takes about 3 minutes, downloads about 1 GB and needs no keys. For the Google extras, copy
`.dev.vars.example` to `.dev.vars` and fill in the keys (it is git-ignored).

## Deploy

```bash
npx wrangler deploy
```

Keys are Worker secrets, never in the repo:

```bash
npx wrangler secret put GOOGLE_MAPS_KEY
```

```bash
npx wrangler secret put GOOGLE_KEY
```

### Automatic deploys

`.github/workflows/deploy.yml` runs the tests, rebuilds the place data and
deploys on every push to `main`, every Monday (to pick up new data), and on
demand. It needs two repository secrets:

1. In the Cloudflare dashboard, **My Profile → API Tokens → Create Token**, use
   the **Edit Cloudflare Workers** template.
2. In GitHub, **Settings → Secrets and variables → Actions**, add
   `CLOUDFLARE_API_TOKEN` (that token) and `CLOUDFLARE_ACCOUNT_ID` (shown on the
   Workers & Pages overview page).

Without them the workflow still tests and builds, and skips deploying with a
warning. The Monday run commits `public/data/version.json`, which also stops
GitHub pausing the schedule on a quiet repo.

## Free-plan limits

| Service | Free allowance | When it runs out |
|---|---|---|
| Cloudflare Workers | 100,000 Worker requests a day; static files unlimited | API calls fail until midnight UTC; pages still load |
| Photon, Nominatim, OSRM | Fair use, no fixed number | The Worker's limits and caches keep use low |
| Google Maps (optional) | 10,000 map loads a month | Capped per day; the app falls back to OpenStreetMap |
| Google Places (optional) | 5,000 searches a month | Capped per day; the button reports an error |

## Tests

```bash
node --test tests/*.test.*
```

They check the category rules against real examples, school-rating matching
against the provincial data, and how the Worker splits routes.

## Refreshing school ratings

When Ontario publishes a new year, download the latest English `.xlsx` from
[School information and student demographics](https://data.ontario.ca/dataset/school-information-and-student-demographics)
and run (needs `pip install openpyxl`):

```bash
python3 tools/build_school_ratings.py path/to/file.xlsx "2025-26"
```

The score is not an official ranking: it is the average share of a school's
students meeting the provincial standard across the EQAO tests published for
it, out of 10, plus the share of Ontario schools of the same level it beats.

## Licence

Code: [MIT](LICENSE). Data: see the table above and `public/data/ATTRIBUTION.txt`
(created by the build).
