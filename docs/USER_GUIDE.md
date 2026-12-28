# User guide

School Twin Scanner collects photos, sensor readings, measurements and correction
requests for a 3D reconstruction. Everything you enter stays on your phone until you
export it.

## 1. Install on the iPhone

1. Open the app's address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Start the app from the Home Screen icon from now on. It opens full screen and works
   without a network connection.

Installing matters for more than convenience: iOS can delete the data of a website that
was not opened for a while, and it treats an installed app more kindly. Open
**Home > Storage on this device** and tap **Request persistent storage** once.

The app's language follows the phone (English or German); you can change language and
light/dark theme under **More > Settings**.

## 2. The five tabs

| Tab | What it is for |
|---|---|
| **Home** | Progress, totals, the running session, what to photograph next, storage |
| **Areas** | The tree of buildings, floors, rooms and outdoor areas with their status |
| **Scan** | Start and end sessions, choose the area, take photos |
| **Map** | Schematic progress map, coloured by status |
| **More** | Measurements, 3D corrections, model viewer, export, import, settings |

## 3. Areas

The app starts with a tree: *School > Exterior* (Turnhalle, Schulhaus Arena, Schulhaus
Widmermatte, Gemeindesaal Arena, Pausenplatz, Parking, Outdoor Areas, Roof) and
*School > Interior* (Ground Floor, First Floor, Second Floor, Classrooms, Hallways,
Staircases).

- **Add your own**: tap **+** on the Areas tab, or **Add sub-area** inside an area. Give
  it a name (for example `Room 204`), a type and the area it belongs to.
- **Rename, notes**: open the area, edit, tap **Save**.
- **Status by hand**: *Not started*, *Needs scanning*, *Scanning*, *Ready for
  reconstruction*. An area switches to *Scanning* by itself with its first photo. Set
  *Ready for reconstruction* when you think an area has enough photos. The later stages
  (Stage 1 draft, Stage 2, corrections, complete) are set by the reconstruction pipeline
  and arrive with a progress pack.
- **Delete**: only areas you created, and only while they have no photos, measurements,
  corrections or sub-areas.

## 4. A scan session

1. **Scan > Start session.** The name is suggested (`School_Scan_Day_001`, `…_002`, …).
   You can change it; only letters, digits, `_` and `-` are allowed because it becomes the
   name of the ZIP file.
2. **Choose the area** you are standing in. Every photo is filed under the area that is
   selected at that moment, so change it whenever you move on.
3. **Enable sensors** and allow location and motion access when the phone asks.
4. Take photos (see below).
5. **End session** when you are done for the day (tap twice). An ended session can still
   be viewed and exported.

### Three ways to add photos

| Button | Use it when | Resolution | Sensor data |
|---|---|---|---|
| **Live camera** | you take many photos in a row | what the browser offers for video, lower than the camera app | read at the moment of the shutter |
| **Phone camera** | you want the best image quality | full resolution of the phone camera | read when you tap the button, a moment *before* the photo |
| **From library** | photos already exist on the phone | as stored | none |

With **Phone camera**, stand where you will take the photo and point the phone at the
subject *before* tapping the button, so that position and direction fit the photo.

Photos from the library take their capture time from the file's modification time. On
iOS the picker may create a temporary copy first, so the shown time can be the time of
import instead.

### Sensors

The panel on the Scan tab shows what is available right now:

- **GPS**: position with accuracy in metres. Indoors it is often poor or missing.
- **Compass / tilt**: direction and tilt of the phone. On the iPhone the motion permission
  has to be given again after each start of the app: tap **Enable sensors**.

If a value is not available (permission denied, no signal, no fix in time), the photo is
stored **without** that value and with the reason. The app never guesses a value and
never reuses the value of an earlier photo.

**Typing values by hand:** open a photo, tap **Enter values by hand**, fill in what you
know (position, heading, tilt) and save. Such values are marked as entered by hand.

### Photo list

Open a session (**Scan > session name**) to see its photos grouped by area. Tap a photo to
add notes and tags, move it to another area, look at its sensor data, or delete it.

## 5. Measurements

**More > Measurements > +**: choose the area, name the object (`door`), choose the
quantity (height, width, length, depth, diameter, distance, other), enter value and unit
(mm, cm, m), add a note and optionally link a photo of that area. Measurements can be
edited and deleted in the list.

## 6. 3D corrections

When a 3D model is wrong, **More > 3D corrections > +**: choose area and object, describe
what has to change ("The door is too tall. Actual height is 198 cm."), tick the
measurements that prove it, save, then attach reference photos (screenshots are fine).
The status starts as *Pending*; the pipeline's answer (*Processing*, *Completed* and a
short text) arrives with the next progress pack.

## 7. Progress map

Two buttons at the top choose between **Outdoors** (the site map below) and **Indoors** (the interior plan).

### Indoors

1. Draw the rooms, doors and notes in the plan drawing page on a computer and save `innenplan.json`.
2. Bring the file to the phone and load it with **More > Import**. Every room becomes an area; the general interior
   areas (Classrooms, Hallways …) disappear unless they already hold photos.
3. **Map > Indoors**: choose building and floor, tap a room, **Scan here**. The colours and the heat map work as outdoors.

A new version of the plan can be loaded at any time; photos, status and your own notes stay with their room. Every export
carries the plan, so the pipeline knows where each room stands. The plan stays on the device otherwise.

### Outdoors

The map is a **schematic drawing, not to scale**. Each shape is an area. The site layer
comes with a **built-in aerial photo of the school grounds** (swisstopo SWISSIMAGE, north
up, attribution shown under the map). The five seeded shapes are the **exact building
outlines** (official footprints, swisstopo VECTOR25) on that photo — Turnhalle (both halls),
Schule Arena, Widmermatte, Saal Arena, and the Pausenplatz as the open paved area between
them — so the map matches the real site; shapes may share edges but never overlap.

- **Two views**, switch with the **Status / Heat map** buttons above the map:
  - *Status*: colour = area status (nine colours, legend below the map).
  - *Heat map*: colour = how many photos the area has compared with the target for this
    kind of area (building 40, outdoor 30, room 20, roof / hallway / staircase 15,
    custom 20): grey = none, red-orange = few, yellow = about half, green = enough. The
    number under the name is `photos / target`. Only decodable, non-duplicate photos count.
- **Own background**: *Choose own image* below the map (or *Layer settings* in edit
  mode) picks a photo from the phone; it replaces the built-in aerial, is stored only on
  the phone and is never exported. *Built-in aerial* switches back.
- Small shapes show short labels on the map (*Schule Arena*, *Widmermatte*, *Saal Arena*);
  the full name stays in the area list, on the area page and in every export.
- Tap a shape to open the area.
- Tap the **pencil** to arrange the map: drag a shape to move it, drag its corner handle
  to resize (an outline scales with it), drag the **round handle above it** to rotate, or
  use the **↺ −5° / 0° / ↻ +5°** buttons for the selected shape. **Place** areas that are
  not on the map yet, **Remove from map**.
- Layers: *Site* and one per floor. Add your own with **+**.

Below the map, **What to photograph next** lists areas that are flagged, have only a few
photos, or have none yet, plus recommendations from the last progress pack.

## 8. Export

**More > Export** (or **Export this session** inside a session):

1. Choose the session. The screen shows what the archive will contain and how large the
   image data is.
2. Options:
   - **Images**: *Original files* (default) or *Resized* (long edge 2560 px, much
     smaller). The originals always stay in the app.
   - **Maximum size per file**: choose 10, 25, 50, 100 or 500 MB if the place you upload
     to limits the file size. The export is then split into parts named
     `…_part01of03.zip`.
   - **Corrections**: open ones (default), all, or none.
3. Tap **Create ZIP** (or **Prepare export** and then **Build ZIP** per part).
4. Tap **Share / send** to hand the file to another app (Files, a messenger, AirDrop), or
   **Save file** to download it.

With several parts, build and send them one after the other; the phone only holds one
finished part at a time. All parts belong together.

Exporting does not delete anything. Keep exported archives as your backup.

## 9. Import

**More > Import > Choose ZIP files** accepts two kinds of files:

- **Scan archives** written by this app. Use this to restore data on a new phone or after
  deleting the app data. Pick all parts of a split export (together or one by one).
  Records that already exist are not duplicated; what you changed on the phone is kept.
- **Progress packs** from the reconstruction pipeline (`School_Progress_<date>.zip`). They
  update area status, pipeline notes, correction results and 3D models. Your photos,
  measurements and notes are never changed by a progress pack.

Any other ZIP is refused with a message and nothing is changed.

## 10. 3D model viewer

**More > 3D model viewer** lists the areas the pipeline has reported on. Choose an area
and switch between **Stage 1 draft** and **Stage 2 model**. One finger rotates, two
fingers zoom and move, **Reset view** returns to the start. If only a preview image
exists, it is shown instead. **Open .glb file from device** displays any `.glb` file
without storing it.

## 11. Settings and deleting data

**More > Settings**: theme, language, default part size and image mode for exports, app
and format version.

**Delete all local data** removes every session, photo, measurement, correction, model
and setting from the phone after you type the confirmation word. This cannot be undone:
export first.

## 12. Tips for good scans

- Walk around the object and overlap the photos generously; photograph every side.
- Keep the phone upright and steady; avoid motion blur and strong backlight.
- Change the active area as soon as you enter another room or walk to another side.
- Measure a few clear dimensions per area (door height, window width, room length). A
  model can only get its real size from measurements.
- Export at the end of every scan day.

## 13. Troubleshooting

| Problem | What to do |
|---|---|
| Live camera stays black or shows an error | Allow camera access for the site in the iOS settings, or use **Phone camera** |
| Compass shows "Not enabled" | Tap **Enable sensors**; on the iPhone this is needed after every app start |
| Compass shows "Permission denied" | Allow *Motion & Orientation Access* for the site, close the app completely and open it again |
| GPS shows "No position in time" | Wait outdoors for a fix; indoors, type the position by hand if you need it |
| **Share / send** is missing or fails | Use **Save file**, then send the file from the Files app |
| The export is too large to upload | Choose a maximum size per file, or the resized image mode |
| Storage is almost full | Export old sessions, check the archives, then delete those sessions in the app |
