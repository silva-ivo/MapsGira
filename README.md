# MapsGira

A mobile-first web page that plans bike routes in Lisbon using as many bike lanes as possible, and shows the nearest [Gira](https://www.gira-bicicletasdelisboa.pt/) bike-share stations to your start and destination.

It is a static site: no build step, no server, no API keys. Fork it, turn on GitHub Pages, and you have your own copy.

The interface and voice prompts are in Portuguese (pt-PT); the code and docs are in English.

## Features

- Full-screen map with **From** and **To** fields: search an address or Gira station, use your current location (◎), tap the map, or paste coordinates / a full Google Maps link. Markers can be dragged.
- **Gira mode**: walk to the nearest station → ride to the station nearest your destination → walk to the end. If the trip is very short, it suggests walking.
- **Own bike mode**: a direct bike route, no stations.
- The bike leg is drawn **green** on bike lanes and **orange** on roads; walking legs are dotted.
- Summary with time, distance, % on bike lanes and station names.
- **Lane priority** slider, from “Balanced” to “Bike lanes only” (sets the profile's `road_penalty`: 1, 2, 4, 8, 25).
- **Navigation**: next-manoeuvre banner, optional voice, off-route warning with automatic recalculation, and automatic switching between walking and riding legs at the stations. The camera follows you like a car navigator: it zooms in as a turn gets close, zooms out on long stretches and looks ahead along the route. By default it uses a **3D view** (tilted, turned to your direction of travel, with see-through 3D buildings), drawn with MapLibre on top of the planning map; the 2D/3D button switches back to the flat top-down view.
- **Live position** button: first tap turns it on and centres, second re-centres, third turns it off. Keeps the screen awake where the browser allows.
- **Base maps**: Clean and Colourful (OpenFreeMap vector tiles), Cycling (CyclOSM) and Satellite (Esri World Imagery).
- **Export**: open each leg in Google Maps, or download a GPX of the exact route for apps like OsmAnd, Organic Maps or Komoot.
- The route is kept in the URL (`#from=…&to=…`), so you can bookmark or share it.

## Deploy your own copy

1. **Fork** this repository (or clone it and push it to a new repository of your own).
2. In your repository, open **Settings → Pages**.
3. Under *Build and deployment*, set *Source* to **Deploy from a branch**, choose `main` and `/ (root)`, and click **Save**.
4. After a minute your copy is live at `https://<your-user>.github.io/<repository-name>/`.

On GitHub's free plan, Pages only publishes public repositories. Any other static host with HTTPS works too (Netlify, Cloudflare Pages, Vercel…): upload the files as they are.

HTTPS matters: browsers only give a page your location over `https://` (or on `localhost`).

## Install it on a phone

The page is a Progressive Web App: it has a manifest, icons and a service worker, so it can be installed and opens full-screen like an app.

- **iPhone (Safari)**: tap **Share** → **Add to Home Screen**.
- **Android (Chrome)**: menu (⋮) → **Install app** (or use the button in the page's ⓘ dialog).

The service worker caches the app files and the libraries, so it opens instantly and shows the map even with a poor connection; routing, address search and map tiles still need the network. After you publish a new version, it shows up the next time the app is opened. If you change the list of files, bump `CACHE` in `sw.js`.

## Run it locally

Open `index.html` in a browser, or serve the folder to test location features:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

### Simulate navigation on a computer

Open `http://localhost:8000/?sim` (or `?sim=20` to move 20× faster, `?sim=20&detour` to force a detour and test recalculation), pick a route and press **Iniciar navegação** (Start navigation). The position moves along the route by itself.

## How it works

| Part | Service | Notes |
| --- | --- | --- |
| Bike routing | [BRouter](https://brouter.de) public server | Custom profile uploaded with `POST /brouter/profile`; lane priority passed per request as `&profile:road_penalty=N` |
| Walking routing | BRouter `hiking-mountain` profile | Timed at 4.5 km/h |
| Turn instructions | BRouter `&timode=2` | Read from `properties.voicehints` |
| Bike-lane share | BRouter `properties.messages` | `WayTags` per segment, classified with the same rule as the profile |
| Address search | [Photon](https://photon.komoot.io) (OpenStreetMap) | Biased to the Lisbon metro area |
| Map | [Leaflet](https://leafletjs.com) + [MapLibre](https://maplibre.org) | Base maps from OpenFreeMap, CyclOSM, Esri |

### Files

- `index.html`, `style.css`, `app.js`: the page.
- `manifest.webmanifest`, `sw.js`, `icons/`: what makes it installable as an app.
- `data/bike-lanes.brf`: the BRouter profile. It is the standard `trekking` profile plus a `road_penalty` parameter and an `is_cycle_infra` rule that multiplies the cost of every way without bike infrastructure.
- `data/profile.js`: the same profile as a JavaScript string, so the page also works when opened from disk. If you edit the `.brf`, regenerate it:

  ```sh
  node -e 'const fs=require("fs");const p=fs.readFileSync("data/bike-lanes.brf","utf8");fs.writeFileSync("data/profile.js","// Generated from data/bike-lanes.brf so the page also works when index.html is opened directly.\n// Regenerate it if you change the .brf file (see README).\nwindow.BIKE_LANES_PROFILE = "+JSON.stringify(p)+";\n")'
  ```

- `data/stations.js`: 196 Gira station locations, copied from CityBikes on 2026-12-15.

## Adapting it to another city

1. Replace `data/stations.js` with your bike-share stations (`id`, `name`, `lat`, `lon`). The [CityBikes API](https://api.citybik.es/v2/networks) covers hundreds of systems.
2. In `app.js`, change `LISBON` (map centre) and `BBOX` (search area).
3. Rename the strings that mention Gira, if you like.

## Limitations

- Bike lanes come from OpenStreetMap: lanes that aren't mapped there yet are not used.
- Bike and dock availability is not shown (the public Gira feed stopped updating); check the operator's app.
- Address search uses OpenStreetMap data, which misses some businesses. Pasting coordinates or tapping the map always works.
- Navigation only runs while the page is open and the screen is on; phones pause location in the background.
- It relies on free public services (BRouter, Photon, OpenFreeMap, CyclOSM, Esri) with no availability guarantees. Please use them considerately. The Esri satellite imagery is fine for personal use with attribution; check Esri's terms before any commercial use.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Routing by [BRouter](https://github.com/abrensch/brouter). Station data from [CityBikes](https://citybik.es) and [EMEL open data](https://dados.emel.pt).
