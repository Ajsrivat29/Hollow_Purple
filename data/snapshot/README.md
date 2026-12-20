# Bundled map data

`osm-essex.json.gz` is a copy of Essex County's businesses from OpenStreetMap, taken on
2026-12-03 (UTC). It ships with the app so a fresh copy shows listings on the map at once,
with no API key and no wait. The app replaces it in memory, and saves a newer copy to
`data/cache/`, as soon as a live download succeeds.

`offers.json` is the offer finder's state from a local scan (the same format as
`data/cache/discovered-offers.json`): business websites checked, and the verified offers found on them, with
quotes from the pages. It lets a new deployment or clone show offers before its first check; offers are shown
only while their 72-hour verification is current, which the daily check renews.

Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under
the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/).

To update this copy after the app has downloaded fresh data:

```bash
gzip -9 -n -c data/cache/osm-essex.json > data/snapshot/osm-essex.json.gz
npm test
```
