import type { Manifest } from './types';

/** README.md placed in every exported archive. Describes structure, not content. */
export function buildArchiveReadme(manifest: Manifest, partFileName: string): string {
  const { session, part, counts, imageExport } = manifest;
  const partPhotos = manifest.photoIndex.filter((p) => p.part === part.index).length;
  const images =
    imageExport.mode === 'original'
      ? 'Images are the original files, byte for byte as captured.'
      : `Images were re-encoded for export as JPEG (long edge at most ${imageExport.maxLongEdgePx} px, ` +
        `quality ${imageExport.jpegQuality}). The originals remain in the app on the capturing device.`;
  return `# ${session.name}

Scan archive written by School Twin Scanner ${manifest.app.version}.
Format \`${manifest.format}\`, version ${manifest.formatVersion}. Exported ${manifest.exportedAt}.

This file is \`${partFileName}\`, part ${part.index} of ${part.total}.
${
  part.total > 1
    ? 'The session is complete only when all parts are present. Every part carries the full metadata; the photo files are distributed over the parts.'
    : 'The archive holds the complete session.'
}

## Session

| Field | Value |
|---|---|
| Name | ${session.name} |
| Day number | ${session.dayNumber} |
| Started | ${session.startedAt} |
| Ended | ${session.endedAt ?? 'not ended yet'} |

## Counts (whole session)

| Records | Count |
|---|---|
| Areas | ${counts.areas} |
| Photos | ${counts.photos} |
| Measurements | ${counts.measurements} |
| Corrections | ${counts.corrections} |

Image files in this part: ${partPhotos} of ${manifest.photoIndex.length}.

## Structure

\`\`\`text
${session.name}/
├── manifest.json                 format, session, part, counts, photoIndex with sha256
├── README.md                     this file
├── metadata/
│   ├── areas.json                area tree with status, notes and schematic map rectangle
│   ├── photos.json               one record per photo: area, capture mode, GPS, heading, tilt
│   └── measurements.json         measurements taken by hand
├── exterior/<areaId>/<photoId>.<ext>
├── interior/<areaId>/<photoId>.<ext>
└── corrections/
    ├── corrections.json          correction requests for the 3D model
    └── photos/<correctionId>_<n>.<ext>
\`\`\`

## Reading the data

- ${images}
- \`photoIndex\` in \`manifest.json\` lists every image of the session with its size, SHA-256
  and the part that carries it. Image entries are stored uncompressed (ZIP method 0).
- A sensor value that was not measured is \`null\`; \`sensorStatus\` says why
  (\`denied\`, \`unavailable\`, \`timeout\`, \`not_requested\`) or that it was typed in (\`manual\`).
- \`capture.mode\` tells how a photo was taken: \`live\` (in-app camera, sensors read at the
  shutter), \`native\` (system camera, sensors read when the button was pressed) or
  \`library\` (picked from the photo library, no sensor values).
- The map rectangles in \`areas.json\` are a hand-drawn schematic in grid units. They are
  not to scale and not geographic.
`;
}
