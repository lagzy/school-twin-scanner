# School Twin Scanner

A mobile-first, offline-capable web app (PWA) for collecting the raw material of a 3D
reconstruction of a school site: photos with GPS, compass and tilt readings, hand
measurements, and correction requests for the resulting 3D model. One scan session is
exported as a ZIP archive in a documented format and handed to a separate reconstruction
pipeline. The pipeline answers with a "progress pack" (status per area, draft and detailed
`.glb` models), which the app imports and displays.

The app is built for one person walking around with an iPhone. It runs entirely in the
browser, can be added to the Home Screen, and keeps working without a network connection.

## Privacy

**All data stays on the device.** The app has no backend, no account, no analytics, no
tracking and loads nothing from third-party servers (no CDN, no web fonts). Photos,
sensor readings, measurements and settings are stored in the browser's IndexedDB on the
device that captured them. Data leaves the device only when you export a session and
share or save the resulting ZIP file yourself.

This repository contains code only: no photos, no plans, no location and no personal data.

Things to know:

- Browser storage can be cleared by the browser (for example when the device runs low on
  space, or on iOS when a site was not used for a longer time and is not installed to the
  Home Screen). Use **Request persistent storage** on the dashboard and export sessions
  regularly. The export is the backup.
- A map background image you choose is stored locally and is never part of an export.
- Exported archives contain what you captured, including GPS positions. Treat them
  accordingly.

## Features

- **Areas**: a seeded tree (School > Exterior / Interior > …) that you extend with your
  own buildings, floors, rooms and other areas; status and notes per area.
- **Scan sessions**: start/end, automatic name `School_Scan_Day_NNN`, one active area with
  large touch targets, photo list, notes and tags per photo, reassigning and deleting.
- **Three capture modes**, recorded with every photo:
  - *Live camera* (`getUserMedia`, rear camera): sensors are read at the shutter.
  - *Phone camera* (system camera through a file input): full-resolution file, sensors are
    read when the button is pressed.
  - *From library*: several files at once, no sensor values.
- **Sensors**: Geolocation (high accuracy) and device orientation with the iOS permission
  flow. A value that is not available is stored as `null` together with the reason. Values
  can be typed by hand per photo and are then marked `manual`.
- **Measurements** and **3D corrections** with linked measurements and reference photos.
- **Progress map**: an editable *schematic* map (not to scale) with layers, polygon
  outlines, a Status view and a photo **heat map** view; the site layer comes with a built-in
  swisstopo aerial photo (© swisstopo, SWISSIMAGE) and the five seeded shapes are the
  official building footprints (swisstopo VECTOR25) on it; a local photo from the phone can
  replace the aerial
  coloured by status, and a "what to photograph next" list.
- **Dashboard**: totals, status counts, progress, storage usage.
- **3D viewer** (three.js, loaded on demand) for `.glb` models from a progress pack or any
  `.glb` file on the device.
- **Export** as ZIP (optionally split into parts, optionally with resized images) through
  the share sheet or as a download, and **import** of scan archives and progress packs.
- English and German, light and dark theme.

How to use the app is described in [docs/USER_GUIDE.md](docs/USER_GUIDE.md).
The archive formats are specified in [docs/SCAN_FORMAT.md](docs/SCAN_FORMAT.md).

## Development

Requirements: Node.js 22 or newer.

```bash
npm install
npm run dev        # development server
npm test           # unit tests (vitest + fake-indexeddb)
npm run typecheck  # TypeScript only
npm run build      # type-check and build into dist/
npm run preview    # serve dist/ on http://localhost:4173
```

Camera, geolocation, device orientation and the service worker need a secure context.
`localhost` counts as one; to try the app on a phone during development, serve it over
HTTPS (for example through the deployed GitHub Pages site).

### Browser smoke test

`e2e/smoke.py` drives desktop Chrome in an iPhone-sized viewport through a whole round:
session, two photos, measurement, correction, export, archive check, import into a fresh
browser profile, progress pack, 3D viewer, and an offline reload from a sub-path.

```bash
npm run build
py -3 e2e/smoke.py     # or: python e2e/smoke.py
```

It needs Python 3 with `playwright` and `Pillow`, and an installed Google Chrome. The
script starts `npm run preview` if nothing answers on port 4173 and stops it afterwards.
Output (the exported archives and two dashboard screenshots) goes to `e2e/out/`, which is
git-ignored.

### Project layout

```text
src/lib/          data and format logic, no React
  types.ts          record shapes of the archive format
  db.ts             IndexedDB (idb): areas, sessions, photos, blobs, models, settings
  sensors.ts        sensor-to-record mapping and the browser sensor controller
  capture.ts        camera stream, still capture, storing a photo
  exportZip.ts      export plan, part splitting, streamed ZIP writing (fflate)
  importZip.ts      validation and merge of scan archives
  progressPack.ts   progress pack import
  zipReader.ts      random-access ZIP reader over a Blob
  validation.ts     names, paths and JSON records
src/features/     one folder per screen
src/components/   shared UI, hash router, app context
src/i18n/         English and German dictionaries
tests/            unit tests for src/lib
e2e/smoke.py      browser smoke test
scripts/          icon generator (Python + Pillow, run once)
```

## Build and deployment

`npm run build` writes a static site to `dist/`, including `manifest.webmanifest` and the
service worker `sw.js`. All URLs in the build are relative (`base: './'`) and routing uses
the URL hash, so the same build works at a domain root and under any sub-path such as
`https://<user>.github.io/<repository>/` without configuration.

Deployment to GitHub Pages is automated in `.github/workflows/deploy.yml`: every push to
`main` (and a manual run) installs dependencies, runs the unit tests, builds, and deploys
`dist/`. One-time setup in the repository: **Settings > Pages > Source: GitHub Actions**.

Updates: a new version is downloaded in the background and becomes active after the app
has been closed completely and opened twice. A running scan session is never reloaded.

## Notes on the data

- **Original bytes.** Photos are stored and exported byte for byte as the browser hands
  them over. `sha256` in the archive is computed over exactly those bytes. Only the
  optional *resized* export re-encodes images (JPEG, long edge 2560 px, quality 0.85);
  the originals stay in the app.
- **File extensions** follow the image type: `.jpg` for JPEG, but a picked PNG keeps
  `.png`. Readers should use the `path` given in `photoIndex`.
- **Image size** (`width`/`height`) is read from the JPEG/PNG header, i.e. the stored
  pixel matrix before any EXIF rotation.
- **Capture time of library photos** is the file's modification time as reported by the
  browser; browsers do not expose the EXIF capture time of a picked file. On iOS that
  time may be when the picker wrote its temporary copy, i.e. the import time.
- **Heading.** On iOS the app stores `webkitCompassHeading` unchanged (reference
  `magnetic`) with `webkitCompassAccuracy` and `heading.axis: "device_top"` (direction of
  the device's top edge). On other platforms it derives the direction the rear camera
  looks at from `deviceorientationabsolute` and marks it `heading.axis: "camera"`;
  browsers do not say whether that frame uses magnetic or true north, so the reference
  is `unknown`. The raw `alpha`/`beta`/`gamma` angles are stored as `tilt` in both cases,
  with the screen orientation angle as `tilt.screenAngle`. Manual entries use
  `heading.axis: "camera"`.
- **GPS** is attached to a photo only if the fix arrived within the last 10 seconds, or
  arrives within 4 seconds after the shutter. Otherwise the photo gets `gps: null` with
  status `timeout`. Nothing is carried over from an earlier photo.
- **Live camera resolution** is whatever the browser grants for a video stream. On iOS it
  is reported to be lower than the sensor resolution (not yet verified on a real iPhone).
  Use *Phone camera* for full-resolution files.
- **ZIP limits.** Archives are written without ZIP64: one part must stay below 4 GB.
  Choose a part size for larger sessions.
- **3D models.** The viewer reads binary glTF (`.glb`), including meshopt compression.
  Draco-compressed files are not supported.

## What has been verified

Unit tests cover the archive round trip, splitting, validation, progress packs and the
sensor mapping. The browser smoke test runs in desktop Chrome, where the camera is
Chrome's built-in fake device and position and orientation are emulated. Behaviour that
depends on a real iPhone (camera streams and their resolution, the motion/orientation
permission prompt, compass values and their meaning when the phone is held upright, the
share sheet, storage persistence in Safari) cannot be exercised in that setup and needs a
check on the device.

## License

MIT, see [LICENSE](LICENSE).
