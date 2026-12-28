# Scan archive and progress pack formats (v1.3.0)

Authoritative contract between the scanner PWA (`scanner-app/`, public repo) and the ingest
pipeline (`pipeline/`, private workspace). Both sides implement exactly this. Changing a
field means bumping `formatVersion` (semver: major = breaking) and updating both sides.

All JSON is UTF-8, timestamps are ISO 8601 UTC (`2026-12-17T14:03:22.120Z`), all IDs are
strings. A value that was not measured is `null`. It is never guessed, defaulted or copied
from another photo.

## 1. Areas

An area is one scannable unit (building exterior, playground, floor, room, hallway …).

| Field | Type | Notes |
|---|---|---|
| `id` | string | stable slug, `^[a-z0-9]+(-[a-z0-9]+)*$`, unique in the project |
| `name` | string | display name |
| `domain` | `"exterior"` \| `"interior"` | top-level folder in the archive |
| `kind` | `"site"` \| `"building"` \| `"outdoor"` \| `"roof"` \| `"floor"` \| `"room"` \| `"hallway"` \| `"staircase"` \| `"custom"` | |
| `parentId` | string \| null | tree structure |
| `status` | status enum (below) | |
| `custom` | boolean | `true` when created by the user in the app |
| `notes` | string | |
| `map` | `{ "layer": string, "x": number, "y": number, "w": number, "h": number, "rot"?: number, "points"?: [number, number][][], "labelAt"?: [number, number] }` \| null | schematic map shape, grid units, not geographic; optional `rot` = rotation in degrees clockwise around the centre (absent = 0, added in 1.1.0); optional `points` = exact outline(s) as rings of at least 3 `[x, y]` points (unrotated, absolute); `x`/`y`/`w`/`h` is then the bounding box of the rings; optional `labelAt` = label anchor `[x, y]` (default: centre of the bounding box); both added in 1.2.0 |

Status enum (same strings everywhere):

`not_started`, `needs_scanning`, `scanning`, `ready_for_reconstruction`,
`stage1_draft_ready`, `stage2_in_progress`, `stage2_complete`, `needs_corrections`, `complete`

The app sets `not_started` … `scanning` and may propose `ready_for_reconstruction`.
From `ready_for_reconstruction` on, the pipeline is authoritative; the app receives those
states through a progress pack (§4).

## 2. Scan archive

File name: `<sessionName>.zip`, or `<sessionName>_part01of03.zip` when split.
`sessionName` matches `^[A-Za-z0-9_-]{1,80}$`, default `School_Scan_Day_001`.
All entries live under one root folder named `<sessionName>/`.

```text
School_Scan_Day_001/
├── manifest.json
├── README.md
├── metadata/
│   ├── areas.json
│   ├── photos.json
│   ├── measurements.json
│   └── plan.json            (optional, §5)
├── exterior/
│   └── <areaId>/<photoId>.jpg
├── interior/
│   └── <areaId>/<photoId>.jpg
└── corrections/
    ├── corrections.json
    └── photos/<correctionId>_<n>.jpg
```

Entry paths use `/`, are relative, never contain `..`, a drive letter or a leading `/`.
Photo entries are stored uncompressed (ZIP method 0); JSON and Markdown may be deflated.
Entries may be written with ZIP data descriptors. A part must stay below 4 GB (no ZIP64).
The file extension of a photo follows its image type (`.jpg`, `.png`, `.heic` …); readers
take the path from `photoIndex`, never build it from the id.

### 2.1 `manifest.json`

```json
{
  "format": "school-twin-scan",
  "formatVersion": "1.3.0",
  "app": { "name": "school-twin-scanner", "version": "0.3.0" },
  "exportedAt": "2026-12-17T15:00:00.000Z",
  "session": {
    "id": "0f6f2a0e-3f0b-4d0e-9a55-0c8a6f1f5b11",
    "name": "School_Scan_Day_001",
    "dayNumber": 1,
    "startedAt": "2026-12-17T13:00:00.000Z",
    "endedAt": "2026-12-17T14:45:00.000Z",
    "notes": "",
    "device": { "userAgent": "…", "platform": "iPhone" }
  },
  "part": { "index": 1, "total": 1 },
  "imageExport": { "mode": "original", "maxLongEdgePx": null, "jpegQuality": null },
  "counts": { "areas": 15, "photos": 48, "measurements": 5, "corrections": 1 },
  "files": {
    "areas": "metadata/areas.json",
    "photos": "metadata/photos.json",
    "measurements": "metadata/measurements.json",
    "corrections": "corrections/corrections.json"
  },
  "photoIndex": [
    { "id": "p-…", "path": "exterior/main-building/p-….jpg", "bytes": 2481123,
      "sha256": "…64 hex…", "part": 1 }
  ]
}
```

- `counts` and the metadata files always describe the **whole session**, in every part.
  `areas.json` holds the whole area tree including the structural nodes `school`,
  `exterior` and `interior`. `measurements.json` also carries measurements without a
  session, and `corrections.json` every correction that is not yet `completed`, so each
  export repeats them; readers merge by `id`.
- `photoIndex` lists every photo of the session with the part that carries its bytes; a
  part contains only the photo files whose `part` equals `part.index`. Correction photos
  are indexed the same way (`path` under `corrections/photos/`).
- `sha256` is over the exported bytes (after an optional resize).
- `imageExport.mode`: `"original"` (bytes as captured) or `"resized"` (re-encoded JPEG,
  long edge `maxLongEdgePx`, quality `jpegQuality`). The app keeps the originals locally
  either way.

### 2.2 `metadata/photos.json` — array

```json
{
  "id": "p-0f6f2a0e",
  "sessionId": "0f6f2a0e-…",
  "areaId": "main-building",
  "path": "exterior/main-building/p-0f6f2a0e.jpg",
  "mime": "image/jpeg",
  "bytes": 2481123,
  "sha256": "…",
  "width": 4032,
  "height": 3024,
  "capturedAt": "2026-12-17T13:05:11.300Z",
  "capture": { "mode": "live", "sensorTiming": "at_shutter" },
  "gps": { "lat": 46.0, "lon": 8.0, "altitudeM": 432.1, "accuracyM": 6.5,
           "altitudeAccuracyM": 4.0, "source": "device" },
  "heading": { "degrees": 212.4, "accuracyDeg": 15, "reference": "magnetic",
               "source": "device", "axis": "camera" },
  "tilt": { "alpha": 12.1, "beta": 78.4, "gamma": -1.2, "source": "device",
            "screenAngle": 0 },
  "sensorStatus": { "gps": "ok", "orientation": "ok" },
  "notes": "",
  "tags": []
}
```

- `capture.mode`: `"live"` (in-app camera, sensors sampled at the shutter),
  `"native"` (system camera through a file input; sensors sampled when the button was
  pressed, so `sensorTiming` is `"before_capture"`), `"library"` (picked from the photo
  library; `sensorTiming` is `"none"` and sensor fields are `null` unless entered by hand).
- `gps`, `heading`, `tilt` are `null` when unavailable. `source` is `"device"` or
  `"manual"`. `heading.reference`: `"magnetic"`, `"true"` or `"unknown"`.
- `heading.axis` (optional, added in 1.1.0): `"camera"` when `degrees` is the direction
  the rear camera looks at, `"device_top"` when it is the raw compass direction of the
  device's top edge (iOS `webkitCompassHeading`). In landscape these differ by about 90°.
  Manual entries use `"camera"`. Readers of 1.x must accept a missing `axis` (1.0.0
  archives) and must not assume either meaning when it is absent.
- `tilt.screenAngle` (optional, added in 1.1.0): the screen orientation angle in degrees
  at capture (`0`, `90`, `180`, `270`) or `null`, or omitted in 1.0.0 archives. Together
  with `heading.axis: "device_top"` it relates the device-top heading to the camera.
- `sensorStatus.*`: `"ok"`, `"denied"`, `"unavailable"`, `"timeout"`, `"not_requested"`,
  `"manual"`.
- `width`/`height` may be `null` when the browser could not decode the image.

### 2.3 `metadata/measurements.json` — array

```json
{
  "id": "m-1",
  "sessionId": "0f6f2a0e-…",
  "areaId": "room-204",
  "objectLabel": "door",
  "quantity": "height",
  "value": 198,
  "unit": "cm",
  "notes": "inner frame",
  "photoId": null,
  "createdAt": "2026-12-17T13:20:00.000Z",
  "origin": "user_measured"
}
```

`quantity`: `height`, `width`, `length`, `depth`, `diameter`, `distance`, `other`.
`unit`: `mm`, `cm`, `m`. `sessionId` may be `null` (measurement added outside a session).
`origin` is always `user_measured` in archives; the pipeline uses the same record shape
with `plan`, `photogrammetry` or `ai_estimate` for its own values.

### 2.4 `corrections/corrections.json` — array

```json
{
  "id": "c-1",
  "areaId": "room-204",
  "objectLabel": "door",
  "text": "The door is too tall. Actual height is 198 cm.",
  "status": "pending",
  "measurementIds": ["m-1"],
  "photoPaths": ["corrections/photos/c-1_1.jpg"],
  "createdAt": "2026-12-17T13:21:00.000Z",
  "updatedAt": "2026-12-17T13:21:00.000Z",
  "resolution": ""
}
```

`status`: `pending`, `processing`, `completed`.

### 2.5 Validation rules (ingest)

An archive is a valid scan archive only if all of these hold:

1. It is a readable ZIP with exactly one root folder and no unsafe entry path.
2. `manifest.json` exists, `format` is `school-twin-scan`, major version is `1`.
3. Every file named in `files` exists and parses; record counts equal `counts`.
4. Every `photoIndex` entry of this part exists with matching `bytes` and `sha256`.
5. Every photo and measurement references an `areaId` present in `areas.json`.

A ZIP without a `manifest.json` carrying `"format": "school-twin-scan"` is **not** a scan
archive (it is some unrelated ZIP) and is left untouched.
A session is complete when all `part.total` parts have been ingested.

## 3. Draft and preview models

glTF binary (`.glb`), metres, +Y up (glTF convention), origin at the project site origin.

## 4. Progress pack (pipeline → app)

`School_Progress_<YYYY-MM-DD>.zip`, flat root:

```text
progress.json
models/<areaId>.stage1.glb
models/<areaId>.stage2.glb
previews/<areaId>.png
```

```json
{
  "format": "school-twin-progress",
  "formatVersion": "1.2.0",
  "generatedAt": "2026-12-18T09:00:00.000Z",
  "areas": [
    { "id": "main-building", "name": "Main Building", "domain": "exterior",
      "kind": "building", "parentId": "exterior", "status": "stage1_draft_ready",
      "photoCount": 48,
      "stage1": { "model": "models/main-building.stage1.glb", "updatedAt": "…" },
      "stage2": { "model": null, "preview": null, "updatedAt": null },
      "notes": "Roof photos missing." }
  ],
  "corrections": [ { "id": "c-1", "status": "completed", "resolution": "Door set to 1.98 m.",
                     "updatedAt": "…" } ],
  "nextRecommended": [ { "areaId": "roof", "reason": "No photos yet." } ]
}
```

Import in the app: area `status`, `notes` and model references are taken from the pack
(areas unknown to the app are created), correction `status`/`resolution` are updated by
`id`, models and previews are stored locally for the viewer. Photos, measurements and
user notes in the app are never changed by a progress pack. A model path may be `null`
when the pack was built without models to stay under an upload limit.

## 5. Interior plan (optional, since 1.3.0)

`metadata/plan.json` tells where every room, door and staircase is. It is drawn in the plan drawing page,
imported into the app as a plain JSON file and carried by every part of every later export. It is not named in
`manifest.files`; readers without plan support ignore it, a broken plan never invalidates an archive.

```json
{
  "format": "school-twin-plan", "version": 1, "updatedAt": "2026-12-28T12:00:00.000Z",
  "buildings": [ { "id": "main-building", "name": "Main Building", "footprint": [[0, 0], [12, 0], [12, 8], [0, 8]],
                   "holes": [], "storeyHeightM": 3.3, "entranceSteps": 1 } ],
  "rooms": [ { "areaId": "main-eg-room-1", "buildingId": "main-building", "level": 0, "kind": "room",
               "name": "Room 1", "outline": [[0, 2.5], [7, 2.5], [7, 8], [0, 8]], "measured": false, "stepsUp": 0,
               "tags": ["Piano"], "notes": "" } ],
  "doors": [ { "id": "d1", "buildingId": "main-building", "level": 0, "kind": "door", "at": [3, 2.5],
               "direction": [1, 0], "widthM": 0.9 } ],
  "stairs": [ { "id": "s1", "buildingId": "main-building", "level": 0, "at": [11, 1.2], "direction": [-1, 0],
                "widthM": 1.5, "lengthM": 5, "form": "straight", "turn": "left", "rise": "storey", "steps": null } ],
  "labels": [ { "id": "l1", "buildingId": "main-building", "level": 0, "at": [9, 1], "text": "Vending machine" } ]
}
```

- Coordinates are site metres: x east, y north, one origin for the whole site. `level` 0 is the ground floor.
- `kind` of a room: `room`, `hallway`, `staircase`, `custom`; of a door: `door`, `entrance` (in an outer wall),
  `passage` (no leaf). `direction` is the unit vector along the wall.
- `stairs` (optional): `at` is the middle of the lowest step, `direction` the unit vector of the way up, `lengthM`
  and `widthM` the ground the whole flight covers. `form` `return` has a landing and comes back beside its foot on the
  `turn` side. `rise` `storey` leads to the next level, `steps` climbs `steps` steps of 0.17 m. A flight whose middle
  lies in no room is outside.
- Optional: `buildings[].holes` are inner courtyards; `rooms[].stepsUp` lifts (or lowers) a floor against its storey, in steps.
- `rooms[].areaId` is an area of `areas.json`. It stays the same when a room is renamed or moved.
- The plan is a **sketch from memory**: it decides the place of a room and what a door joins, it is never a
  measurement. The newer `updatedAt` wins everywhere.
