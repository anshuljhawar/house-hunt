# house-hunt

Enter a house address and see what's nearby on a map: schools, Walmart,
community centres, plazas, malls, Indian grocery stores, temples, or any
category you add in the page.

Runs entirely on free OpenStreetMap data, with no API key: Leaflet for the map,
Photon for address autocomplete, Nominatim for nearby places. Results are cached
in the browser for a day.

## Run

```bash
python3 -m http.server 4317
```

Then open http://localhost:4317.

## Categories

Defaults live at the top of `app.js` as search recipes (OpenStreetMap tags plus
name filters). Places the map data is missing can be pinned by hand in the page. Categories
added or removed in the page are saved in the browser; "Reset list to defaults"
restores the defaults.
