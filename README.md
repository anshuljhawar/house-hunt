# house-hunt

[![CI](https://github.com/anshuljhawar/house-hunt/actions/workflows/ci.yml/badge.svg)](https://github.com/anshuljhawar/house-hunt/actions/workflows/ci.yml)
[![Deploy](https://github.com/anshuljhawar/house-hunt/actions/workflows/deploy.yml/badge.svg)](https://github.com/anshuljhawar/house-hunt/actions/workflows/deploy.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/anshuljhawar/house-hunt/badge)](https://scorecard.dev/viewer/?uri=github.com/anshuljhawar/house-hunt)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Thinking about buying a house in Canada or the US? Enter its address and see
what's nearby on a map, sorted by drive distance, with the route to the closest of each:

- 🏫 Schools, with ratings from published test results in Ontario, BC, Alberta and US public schools,
  and the schools a house is zoned for (US public schools and Surrey, BC)
- 🛒 Walmart
- 🏛️ Community centres
- 🏬 Plazas (large and small in different colours)
- 🛍️ Shopping malls
- 🥭 Indian grocery stores
- 🛕 Temples
- 🚆 Transit stations: subway, light rail and train (TTC, GO, UP Express, NYC Subway, Metrorail…)
- 🧺 Costco, FreshCo, No Frills and Fortinos (Canada) / Costco, Target, Trader Joe's and Whole Foods (US)
- anything else you add: hospitals, parks, gyms, gurdwaras, bakeries…

Categories that only make sense in one country (or province) show only there.
Zoomed out, nearby pins of one category combine into a bubble with the count
("🏫 12"), splitting apart as you zoom in.
Save the places you travel to often, like work or school, and each house also shows
the **commute**: the drive, and a public transit trip arriving at 8:30 on a weekday.

Live at https://househunt.pro. It is free to run: built
on open data and Cloudflare's free plan, with no paid service required.

## How it works

Place data is **built ahead of time from open datasets** and served as static
files, so a search calls no place API and finishes in about a second:

| What | Source | Licence |
|---|---|---|
| Shops, temples, community centres, malls, schools… (Canada and US) | [Overture Maps](https://overturemaps.org) places | CDLA-Permissive-2.0 (Foursquare data Apache-2.0) |
| Walmart, Costco, Target, Trader Joe's, Whole Foods, No Frills, Fortinos | Each chain's own store list, via [All The Places](https://alltheplaces.xyz) | CC0-1.0 |
| Extra community centres, libraries, schools, places of worship, parks, pharmacies, supermarkets (where Overture lacks them) | OpenStreetMap, via [Geofabrik](https://download.geofabrik.de) extracts | ODbL |
| Plazas, with their size | OpenStreetMap, via Overture's land use layer | ODbL |
| Transit stations | Each agency's GTFS timetable, found through the [Mobility Database](https://mobilitydatabase.org) | Each agency's own (listed in `transit/sources.json`) |
| School ratings, Ontario | Ministry of Education, School information and student demographics (EQAO results) | Open Government Licence – Ontario |
| School ratings, BC | Foundation Skills Assessment and Graduation Assessments, with the K-12 school list | Open Government Licence – British Columbia |
| School ratings, Alberta | Provincial Achievement Test results by school; locations from Statistics Canada's Open Database of Educational Facilities | Open Government Licence – Alberta / – Canada |
| School zones, US | [NCES School Attendance Boundary Survey](https://nces.ed.gov/programs/edge/SABS) 2015-16 | Public domain |
| School zones, Surrey | City of Surrey school catchments | Open Government Licence – City of Surrey |
| School ratings, US | EDFacts 2021-22 state test results (US Department of Education), via the [Education Data Center](https://www.eddatacenter.org); locations from NCES EDGE | Federal data; Education Data Center mirror free for non-commercial use with credit; NCES public domain |

`tools/build_places.py` turns those into about 9 million places in roughly 8,300
map tiles in `public/data/`. Tiles adapt to density, from 1° in empty country
down to 1/64° downtown, which keeps the whole of Canada and the US under the
free plan's 20,000-file limit. A search loads only the tiles around the house,
typically a few hundred KB. Business services, salons and hotels are left out
to keep the data small. Outside Canada and the US the page says so.

`tools/build_transit.py` reads the route list of every Canadian and US feed in
the Mobility Database (with partial downloads, so it stays quick), downloads in
full only the ~75 agencies that run trains, and keeps their stations: about 4,300,
in 1.9 MB. Street-running streetcar stops are left out; bus stops too.

A few lookups stay live, and go through the Cloudflare Worker in
`worker/index.js`:

| Lookup | Service | Per address |
|---|---|---|
| Address suggestions while typing | [Photon](https://photon.komoot.io) | a few, cached for a day (Photon sometimes refuses Cloudflare's network; the page then asks it directly) |
| Finding the address | [Nominatim](https://nominatim.org) | 1, cached for 30 days |
| Drive distances (lists are sorted by drive), times and route lines | [OSRM](https://project-osrm.org) | 1–2 for distances plus 1 for route lines, cached for a week |
| Transit trip to each saved commute place | [Transitous](https://transitous.org) | 1 per place, cached for a week; capped at 500 new trips a day site-wide |

The Worker sends an identifying User-Agent, caches what each service allows,
limits how often one visitor can call (60 suggestions, 20 route requests and 6
address lookups a minute), and has an off switch per service (`DISABLE` in
`wrangler.jsonc`) in case an operator asks. Transitous is a volunteer service for
open-source, non-commercial apps; it asks projects above 720 trip searches a day
to talk to them first, so the Worker counts new trips site-wide (a small
Cloudflare Durable Object, `DAILY`) and stops at 500. The same counter caps
Google map loads at 300 a day and Google searches at 150 requests a day, so a
busy day can't run up a bill even if no quota is set in Google Cloud. Google and
Foursquare results are never cached.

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

### Sign-in after the free searches

With **`FIREBASE_API_KEY`** set (the web API key of the Firebase project named by
`FIREBASE_PROJECT_ID` in `wrangler.jsonc`), each browser gets 5 free house
searches (different addresses; searching one again is free, and commute or pinned
places don't count). After that the page asks the visitor to sign in with Google
or an emailed link (Firebase Auth), and the Worker checks the Firebase ID token
itself. The `DAILY` Durable Object remembers which places each browser has
searched, and also allows 20 per network in 30 days, so clearing the browser
doesn't start over. It stores only salted SHA-256 hashes of the browser id, the
network (IPv4 address or IPv6 /64) and the place, never the values themselves;
the salt is random and kept only in that Durable Object. A browser or network
with no search for 30 days is deleted in the once-a-day cleanup. The Firebase code is only downloaded by visitors who sign in.
In the Firebase console, turn on the Google and Email link providers, and add
your site's address under Authentication → Settings → Authorized domains.
Without the key, searches are unlimited and there is no sign-in.

Signed-in visitors get a profile picture by the title. Their recent addresses,
categories, commute places, pinned places and search distance are saved to their
account (`/api/me`, one small `USERS` Durable Object per person, reachable only
with their Firebase ID token), so they're the same on every device. The first
sign-in on a browser combines its things with the account's; after that the
account's are used. The profile menu can delete them.

## Run locally

You need Node.js 22.19 or newer (`nvm use` reads `.nvmrc`) and Python 3.

```bash
pip install duckdb
```

```bash
python3 tools/build_places.py
```

```bash
python3 tools/build_transit.py
```

For school ratings and zones too (optional; downloads about 1.6 GB more the first time):

```bash
pip install openpyxl shapely pyshp
```

```bash
python3 tools/build_school_ratings.py && python3 tools/build_school_zones.py
```

Then start the site:

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:4317. `npm run dev` is `wrangler dev` with a small shim
(`tools/dev-watch-shim.cjs`) that stops it watching each of the ~15,000 files in
`public/data`; on macOS that many file watchers makes it fail with `spawn EBADF`.
The pip install is needed once; the builds
take about 5 minutes together, download about 1.5 GB and need no keys. For the Google extras, copy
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

```bash
npx wrangler secret put FIREBASE_API_KEY
```

### Automatic deploys

`.github/workflows/deploy.yml` runs the tests and deploys on every push to
`main`, every Monday, and on demand. The place data is rebuilt (about 13
minutes) on Mondays, on demand, and when a script in `tools/` changes; other
pushes reuse the last build from GitHub's Actions cache and go live in about 2
minutes. To rebuild by hand, run the workflow from the Actions tab. It needs
two repository secrets:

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
| Transitous | Light use; talk to them above 720 trips a day | The Worker stops at 500 new trips a day; commute shows a message |
| Cloudflare Durable Objects | 100,000 requests a day | One per new transit trip, Google map load or Google search, all capped well below it |
| Google Maps (optional) | 10,000 map loads a month | The Worker stops at 300 a day; the app falls back to OpenStreetMap |
| Google Places (optional) | 5,000 searches a month | The Worker stops at 150 requests a day; the button says so |

## Tests

```bash
node --test tests/*.test.*
```

They check the category rules against real examples, school-rating matching
and wording against a sample of real school rows (`tests/fixtures`), which categories show in which country, and how the
Worker reads routes, distances and transit trips.

## School ratings

`tools/build_school_ratings.py` downloads every source itself and runs in the
weekly build. The score is not an official ranking: it is the average share of a
school's students meeting the standard across the tests published for it, out of
10, plus the share of schools of the same level in the same province or state it
beats. Standards differ from place to place, so scores compare only within one.

- **Ontario:** EQAO, Grades 3, 6, 9 and 10, latest year on data.ontario.ca.
- **BC:** share on track or better, Foundation Skills Assessment (Grades 4 and 7)
  and Graduation Assessments (Grades 10 and 12).
- **Alberta:** share of writers at the acceptable standard on the Grade 6 and 9
  Provincial Achievement Tests. About 120 schools opened since 2022 have no
  location in Statistics Canada's list yet and are left out.
- **US:** share proficient in maths and reading, 2021-22, the latest year
  available as one free national file (ed.gov stopped publishing these files).
  Illinois and Utah are missing from it, and in some big states (CA, TX, NY, FL…)
  high schools have no results. The two source files are 1 GB; the build keeps a
  reduced copy in `.cache/schools/`, which CI caches.
- **Not available:** Quebec, Saskatchewan, Manitoba and the Atlantic provinces
  publish school results only as PDFs, or by board, or not at all.

### School zones

`tools/build_school_zones.py` runs after the ratings build and writes the
attendance boundaries, so each house shows the schools it is zoned for with their
ratings. Only boundaries published under terms that allow reuse are included:

- **US:** NCES School Attendance Boundary Survey, 2015-16: about 73,000
  elementary, middle and high school zones. It is the only national file and NCES
  plans no update, so many districts have redrawn since; the page says so. The zip
  (557 MB) is kept in `.cache/schools/`, which CI caches.
- **Surrey, BC:** the City of Surrey's elementary and secondary catchments.
- **Not available:** most Canadian boards (Toronto, Peel, York, Halton, Durham,
  Ottawa, the Calgary Board of Education, Burnaby, Richmond, Coquitlam) publish only
  PDF maps or an address lookup. Vancouver and Hamilton-Wentworth publish files but
  forbid republishing them; Waterloo Region, Calgary Catholic, Ottawa Catholic and the
  Edmonton boards publish map layers with no licence. Any of these could be added
  with the board's written permission.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described
in [SECURITY.md](SECURITY.md).

## Licence

Code: [MIT](LICENSE). Data: see the table above and `public/data/ATTRIBUTION.txt`
(created by the build).
