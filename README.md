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

## What it does

- **Address autocomplete** as you type.
- **Nearby places** for each category within 2 to 25 km, each with its own icon.
- **Driving routes** from the house to the closest place in every category,
  labelled with distance and time. Click any other place to route to it.
- **Recent addresses** are saved, so you can flip between houses.
- **Your own categories:** add one with an emoji and a search phrase, or remove
  the ones you don't care about.
- **Pin a missing place:** if the map data doesn't know a store or temple, add it
  by name and address.

Everything you save (categories, pins, history, cached results) stays in your
browser's local storage.

## Changing the default categories

Defaults live at the top of `app.js` as search recipes: an OpenStreetMap tag
such as `[amenity=school]` or a text query, plus optional name filters. The
defaults lean towards the Greater Toronto Area (Walmart, GO stations); swap them
for whatever matters where you live.

## Data sources and limits

| Purpose | Service |
|---|---|
| Map tiles and place data | [OpenStreetMap](https://www.openstreetmap.org/copyright) |
| Map display | [Leaflet](https://leafletjs.com) |
| Address autocomplete | [Photon](https://photon.komoot.io) |
| Place search | [Nominatim](https://nominatim.org) |
| Driving routes | [OSRM](https://project-osrm.org) demo server |

These are free public services meant for light personal use, so the app sends
one place search per second and caches results for a day. A new address takes
about 30 seconds.

Results are only as complete as OpenStreetMap is in your area. Small plazas and
ethnic grocery stores are often missing; you can pin them yourself, or
[add them to OpenStreetMap](https://www.openstreetmap.org/fixthemap). Drive
times assume free-flowing traffic.

## Licence

[MIT](LICENSE)
