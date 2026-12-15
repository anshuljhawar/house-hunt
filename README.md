# house-hunt

Thinking about buying a house? Enter its address and see what's nearby on a map,
with the driving distance and time to the closest of each:

- 🏫 Schools
- 🛒 Walmart
- 🏛️ Community centres
- 🏬 Plazas (large and small in different colours)
- 🛍️ Shopping malls
- 🥭 Indian grocery stores
- 🛕 Temples
- 🚆 GO train stations
- 🧺 Costco, FreshCo, No Frills and Fortinos
- anything else you add in the page

It runs on your own machine with free OpenStreetMap data. There is no API key,
no account and no build step.

## Run

You need Python 3.

```bash
python3 serve.py
```

Then open http://localhost:4317.

## Deploy to Cloudflare

The same app runs on Cloudflare's free plan: the files in `public/` are served
as a static site, and `worker/index.js` does the job `serve.py` does locally.

```bash
npx wrangler deploy
```

To use Google Places or Foursquare on the deployed site, add the keys as
secrets (they are never uploaded from `keys.json`):

```bash
npx wrangler secret put GOOGLE_KEY
```

```bash
npx wrangler secret put FOURSQUARE_KEY
```

```bash
npx wrangler secret put GOOGLE_MAPS_KEY
```

A deployed site with keys lets anyone who can open it spend your quotas, so put
it behind a login (for example Cloudflare Access) or deploy without keys.

## What it does

- **Address autocomplete** as you type.
- **Nearby places** for each category within 2 to 25 km, each with its own icon.
- **Driving routes** from the house to the closest place in every category,
  labelled with distance and time. Click any other place to route to it.
- **School ratings (Ontario):** each school shows a score out of 10 from the
  province's published test results, how it compares with other Ontario
  schools, and the Grade 3, 6, 9 and 10 results behind it.
- **Recent addresses** are saved, so you can flip between houses.
- **Your own categories:** start typing and pick from suggestions such as
  Hospital, Park, Gym or Gurdwara, or add anything else with an emoji and a
  search phrase. Remove the ones you don't care about.
- **Pin a missing place:** if the map data doesn't know a store or temple, add it
  by name and address.

Everything you save (categories, pins, history, cached results) stays in your
browser's local storage.

## Optional: fuller results from Google Places and Foursquare

OpenStreetMap misses many small stores, plazas and temples. If you have an API
key for Google Places or Foursquare (or both), the app adds their results to
the map alongside OpenStreetMap's. It works fine without either.

1. Copy `keys.example.json` to `keys.json`.
2. Paste in the keys you have, and leave the other blank:
   - **Google:** an API key with **Places API (New)** enabled. Needs a Google
     Cloud billing account; Google gives a monthly free quota.
   - **Foursquare:** a **service API key** from the Foursquare developer console.
   - **Google map (optional):** put a second, browser key on the `googleMaps`
     line to draw the map with Google Maps instead of OpenStreetMap. This key is
     visible to anyone who opens the page, so restrict it in Google Cloud to the
     **Maps JavaScript API** and to your own addresses (for example
     `http://localhost:4317/*`), and cap "Map loads per day". If Google refuses
     the key, the app falls back to the OpenStreetMap map.
3. Reload the page. The line under the search box shows which sources are on.

`keys.json` is git-ignored and never sent to the browser: the page asks
`serve.py`, which calls Google or Foursquare for it. Only categories with an
`extra` phrase (Google) or an `fsq` recipe (Foursquare) in `app.js`, plus any
category you add yourself, use the keyed sources, to keep request counts low.
Foursquare's text search is loose, so its recipes also filter by Foursquare
category and name. Each new address costs roughly 5 to 10 Google requests and
6 Foursquare requests.

Foursquare's free Sandbox plan is small: 500 free Pro calls when this was
written, so about 80 address searches. With no card on file, calls simply stop
when it runs out.

Google and Foursquare results are never cached, not even briefly: Google's terms
forbid storing names and addresses, and Foursquare's free plan forbids caching
anything except place IDs. So every search, including a repeat of the same
address, spends calls. (OpenStreetMap results are cached in the browser for a
day, as that service asks.)

Check each provider's terms before relying on this beyond personal use. In
particular, Google's terms expect Places results to be shown on a Google map,
so set the `googleMaps` key as well if you use the `google` one.

## Changing the default categories

Defaults live at the top of `app.js` as search recipes: an OpenStreetMap tag
such as `[amenity=school]` or a text query, plus optional name filters. The
defaults lean towards the Greater Toronto Area (Walmart, GO stations); swap them
for whatever matters where you live.

## Data sources and limits

| Purpose | Service |
|---|---|
| Map tiles and place data | [OpenStreetMap](https://www.openstreetmap.org/copyright) |
| Map display | [Leaflet](https://leafletjs.com), or Google Maps with a key |
| Address autocomplete | [Photon](https://photon.komoot.io) |
| Place search | [Nominatim](https://nominatim.org) |
| Driving routes | [OSRM](https://project-osrm.org) demo server |
| Extra places (optional, needs a key) | Google Places API, Foursquare Places API |

These are free public services meant for light personal use, so the app sends
one place search per second and caches OpenStreetMap results in the browser for
a day. A new address takes
about 30 seconds.

Results are only as complete as OpenStreetMap is in your area. Small plazas and
ethnic grocery stores are often missing; you can pin them yourself, or
[add them to OpenStreetMap](https://www.openstreetmap.org/fixthemap). Drive
times assume free-flowing traffic.

## School ratings

Ratings come from Ontario's open dataset
[School information and student demographics](https://data.ontario.ca/dataset/school-information-and-student-demographics)
(Ontario Ministry of Education, Open Government Licence - Ontario), which lists
publicly funded schools with their EQAO results. Private schools are not in it.

The score is not an official ranking. It is the average share of a school's
students who met the provincial standard across the tests published for that
school, shown out of 10, plus the share of Ontario schools of the same level
that it beats. Test results reflect who attends a school as well as how it
teaches, so treat the score as one input, not a verdict.

To refresh the data when the province publishes a new year, download the
latest English `.xlsx` from that page and run (needs `pip install openpyxl`):

```bash
python3 tools/build_school_ratings.py path/to/file.xlsx "2025-26"
```

## Licence

[MIT](LICENSE)
