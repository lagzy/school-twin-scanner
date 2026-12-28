"""Browser smoke test for School Twin Scanner.

Run from the repository root after `npm run build`:

    py -3 e2e/smoke.py            # uses http://localhost:4173/, starts `npm run preview` if needed
    py -3 e2e/smoke.py --headed   # watch it

What it does, in an iPhone-sized viewport of desktop Chrome:
  1. creates a session, adds two photos through the library file input,
     adds a measurement and a correction with a reference photo, ends the session;
  2. exports the session, saves the ZIP as e2e/out/School_Scan_Day_001.zip and checks
     manifest, counts, checksums and compression methods with Python's zipfile; exports it
     once more with resized images;
  3. imports that ZIP into a fresh browser context and checks the totals, then feeds it
     a foreign ZIP (must be refused) and a progress pack with a small .glb (viewer must render);
  4. serves dist/ from a sub-path, checks manifest + service worker there and reloads offline;
  5. exports 12.6 MB of photos as two 10 MB parts and imports both parts again;
  6. takes one photo with the live camera (Chrome's fake camera) and one through the
     phone-camera button with an emulated position and orientation, and one with
     location access denied, and checks what was recorded.

Needs: playwright (with Google Chrome installed) and Pillow.
Exit code 0 means every check passed. The preview server is stopped if this script started it.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import http.server
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.sync_api import BrowserContext, Page, expect, sync_playwright

APP = Path(__file__).resolve().parent.parent
OUT = APP / "e2e" / "out"
DIST = APP / "dist"
SESSION = "School_Scan_Day_001"
VIEWPORT = {"width": 390, "height": 844}
SUB_PATH = "school/twin"

checks_passed = 0


def check(condition: bool, label: str) -> None:
    global checks_passed
    if not condition:
        raise AssertionError(label)
    checks_passed += 1
    print(f"  ok  {label}")


# ---------- fixtures ----------


def make_jpeg(width: int, height: int, label: str, color: tuple[int, int, int]) -> bytes:
    img = Image.new("RGB", (width, height), color)
    draw = ImageDraw.Draw(img)
    for i in range(0, max(width, height), 40):
        draw.line([(i, 0), (0, i)], fill=(255, 255, 255), width=3)
    draw.rectangle([20, 20, width - 20, height - 20], outline=(0, 0, 0), width=4)
    draw.text((40, 40), label, fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88)
    return buf.getvalue()


def make_png(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), (200, 60, 60)).save(buf, "PNG")
    return buf.getvalue()


def make_glb() -> bytes:
    """A 4 x 3 x 2 m box as binary glTF 2.0 (positions + indices, no material)."""
    x, y, z = 2.0, 1.5, 1.0
    positions = [
        (-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z),
        (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z),
    ]
    indices = [
        0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
        2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7,
    ]
    pos_bytes = b"".join(struct.pack("<3f", *p) for p in positions)
    idx_bytes = struct.pack(f"<{len(indices)}H", *indices)
    binary = pos_bytes + idx_bytes
    binary += b"\0" * (-len(binary) % 4)
    doc = {
        "asset": {"version": "2.0", "generator": "school-twin-scanner smoke test"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "box"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(idx_bytes), "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3",
             "min": [-x, -y, -z], "max": [x, y, z]},
            {"bufferView": 1, "componentType": 5123, "count": len(indices), "type": "SCALAR"},
        ],
    }
    text = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    total = 12 + 8 + len(text) + 8 + len(binary)
    return (
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<I4s", len(text), b"JSON") + text
        + struct.pack("<I4s", len(binary), b"BIN\0") + binary
    )


def make_progress_pack(correction_id: str, glb: bytes) -> bytes:
    progress = {
        "format": "school-twin-progress",
        "formatVersion": "1.1.0",
        "generatedAt": "2026-12-18T09:00:00.000Z",
        "areas": [
            {
                "id": "arena-school", "name": "Schulhaus Arena", "domain": "exterior",
                "kind": "building", "parentId": "exterior", "status": "stage1_draft_ready",
                "photoCount": 2,
                "stage1": {"model": "models/arena-school.stage1.glb", "updatedAt": "2026-12-18T08:00:00.000Z"},
                "stage2": {"model": None, "preview": None, "updatedAt": None},
                "notes": "Roof photos missing.",
            }
        ],
        "corrections": [
            {"id": correction_id, "status": "completed", "resolution": "Door set to 1.98 m.",
             "updatedAt": "2026-12-18T08:45:00.000Z"}
        ],
        "nextRecommended": [{"areaId": "playground", "reason": "No photos yet."}],
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("progress.json", json.dumps(progress, indent=2))
        z.writestr(zipfile.ZipInfo("models/arena-school.stage1.glb"), glb, zipfile.ZIP_STORED)
    return buf.getvalue()


def make_foreign_zip() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("report.csv", "date,hours\n2026-12-14,3.5\n")
        z.writestr("notes/readme.txt", "not a scan archive")
    return buf.getvalue()


# ---------- servers ----------


def reachable(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return response.status == 200
    except (urllib.error.URLError, OSError):
        return False


def start_preview(url: str) -> subprocess.Popen | None:
    """Starts `npm run preview` unless something already answers on the URL."""
    if reachable(url):
        print(f"using the server already running at {url}")
        return None
    print("starting `npm run preview` ...")
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        "npm run preview", cwd=APP, shell=True, creationflags=flags,
        stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    deadline = time.time() + 40
    while time.time() < deadline:
        if reachable(url):
            return proc
        if proc.poll() is not None:
            raise RuntimeError("`npm run preview` exited before it answered")
        time.sleep(0.5)
    stop_preview(proc)
    raise RuntimeError(f"preview server did not answer on {url} within 40 s")


def stop_preview(proc: subprocess.Popen | None) -> None:
    if proc is None:
        return
    if sys.platform == "win32":
        # npm runs node through cmd; only the whole tree takes the port down.
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, check=False)
    else:
        proc.terminate()
    proc.wait(timeout=15)
    print("preview server stopped")


class StaticHandler(http.server.SimpleHTTPRequestHandler):
    # Windows may map .js to text/plain through the registry; module scripts need the real type.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json",
    }

    def log_message(self, *args: object) -> None:  # quiet
        pass


def serve_under_sub_path(root: Path) -> tuple[http.server.ThreadingHTTPServer, str]:
    """Copies dist/ to <root>/<SUB_PATH>/ and serves <root>, like a GitHub Pages project site."""
    shutil.copytree(DIST, root / SUB_PATH)
    handler = functools.partial(StaticHandler, directory=str(root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/{SUB_PATH}/"


# ---------- browser helpers ----------


def new_context(browser, color_scheme: str = "dark", **extra) -> tuple[BrowserContext, Page, list[str]]:
    context = browser.new_context(
        viewport=VIEWPORT, device_scale_factor=2, is_mobile=True, has_touch=True,
        locale="en-US", color_scheme=color_scheme, accept_downloads=True, **extra,
    )
    context.set_default_timeout(20_000)
    page = context.new_page()
    problems: list[str] = []
    page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
    page.on("console", lambda m: problems.append(f"console.error: {m.text}") if m.type == "error" else None)
    return context, page, problems


def tid(page: Page, name: str):
    return page.get_by_test_id(name)


def confirm(page: Page, name: str) -> None:
    """Destructive buttons need a second tap."""
    tid(page, name).click()
    tid(page, name).click()


# ---------- the test ----------


def scan_and_export(browser, url: str, photos: list[bytes], reference: bytes) -> Path:
    print("1. scan session")
    context, page, problems = new_context(browser)
    page.goto(url)
    expect(tid(page, "total-photos")).to_have_text("0")
    check(page.viewport_size == VIEWPORT, "iPhone-sized viewport 390 x 844")

    tid(page, "tab-scan").click()
    expect(tid(page, "session-name")).to_have_value(SESSION)
    tid(page, "session-start").click()
    expect(tid(page, "active-session-link")).to_have_text(SESSION)
    check(True, f"session {SESSION} started with the default name")

    expect(tid(page, "capture-library")).to_be_disabled()
    tid(page, "active-area").click()
    tid(page, "active-area-opt-arena-school").click()
    expect(tid(page, "capture-library")).to_be_enabled()
    check(True, "capture is locked until an area is chosen")

    tid(page, "library-input").set_input_files([
        {"name": "front.jpg", "mimeType": "image/jpeg", "buffer": photos[0]},
        {"name": "side.jpg", "mimeType": "image/jpeg", "buffer": photos[1]},
    ])
    expect(tid(page, "session-photo-count")).to_have_text("2")
    expect(tid(page, "recent-photos").locator("img")).to_have_count(2)
    check(True, "two photos added through the library file input, thumbnails shown")
    expect(tid(page, "sensor-gps")).to_have_attribute("data-status", "not_requested")
    check(True, "sensor panel shows GPS as not enabled before any permission is asked")

    print("2. measurement and correction")
    tid(page, "tab-more").click()
    tid(page, "more-measurements").click()
    tid(page, "m-add").click()
    expect(tid(page, "m-area")).to_contain_text("Schulhaus Arena")
    tid(page, "m-object").fill("door")
    tid(page, "m-quantity").select_option("height")
    tid(page, "m-value").fill("198")
    tid(page, "m-unit").select_option("cm")
    tid(page, "m-notes").fill("inner frame")
    tid(page, "m-save").click()
    expect(tid(page, "m-item")).to_have_count(1)
    expect(tid(page, "m-item")).to_contain_text("198 cm")
    check(True, "measurement saved and listed")

    page.goto(url + "#/corrections")
    tid(page, "c-add").click()
    tid(page, "c-object").fill("door")
    tid(page, "c-text").fill("The door is too tall. Actual height is 198 cm.")
    tid(page, "c-measurement").check()
    tid(page, "c-save").click()
    expect(tid(page, "c-status")).to_have_value("pending")
    tid(page, "c-photo-input").set_input_files(
        [{"name": "screenshot.png", "mimeType": "image/png", "buffer": reference}]
    )
    expect(tid(page, "c-photo")).to_have_count(1)
    check(True, "correction saved with linked measurement and one reference photo")

    print("3. dashboard")
    tid(page, "tab-scan").click()
    confirm(page, "session-end")
    expect(tid(page, "session-start")).to_be_visible()
    expect(tid(page, "session-list")).to_contain_text(SESSION)
    check(True, "session ended and listed under earlier sessions")

    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("2")
    expect(tid(page, "total-measurements")).to_have_text("1")
    expect(tid(page, "total-corrections")).to_have_text("1")
    expect(tid(page, "status-count-scanning")).to_have_text("1")
    expect(tid(page, "storage-usage")).not_to_be_empty()
    check(True, "dashboard totals: 2 photos, 1 measurement, 1 correction, 1 area scanning")
    # Viewport shots: what the phone shows, with the tab bar where it belongs.
    page.screenshot(path=str(OUT / "dashboard_dark.png"))
    dark_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    page.emulate_media(color_scheme="light")
    page.screenshot(path=str(OUT / "dashboard_light.png"))
    light_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check(dark_bg != light_bg, f"theme follows the system setting (dark {dark_bg}, light {light_bg})")

    page.goto(url + "#/settings")
    tid(page, "theme-dark").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    check(page.evaluate("getComputedStyle(document.body).backgroundColor") == dark_bg, "manual dark theme overrides a light system")
    tid(page, "lang-de").click()
    expect(page.locator("h1")).to_have_text("Einstellungen")
    tid(page, "lang-en").click()
    expect(page.locator("h1")).to_have_text("Settings")
    tid(page, "theme-system").click()
    check(True, "language toggle switches the UI between German and English")

    print("4. map")
    tid(page, "tab-map").click()
    tid(page, "map-side-indoor").click()
    expect(tid(page, "plan-missing")).to_be_visible()
    tid(page, "map-side-outdoor").click()
    check(True, "the map switches between outdoors and indoors")
    expect(tid(page, "map-disclaimer")).to_contain_text("not to scale")
    expect(tid(page, "map-legend").locator("li")).to_have_count(9)
    # The site layer comes with the bundled swisstopo aerial photo and its attribution.
    bg = tid(page, "map-bg-image")
    expect(bg).to_be_visible()
    bg_href = bg.get_attribute("href") or ""
    check("map/site-aerial.jpg" in bg_href, f"built-in aerial photo of the site is shown ({bg_href})")
    expect(tid(page, "map-attribution")).to_contain_text("swisstopo")
    loaded = page.evaluate(
        "() => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth + 'x' + im.naturalHeight);"
        " im.onerror = () => res('error'); im.src = document.querySelector('[data-testid=map-bg-image]').getAttribute('href'); })"
    )
    check(loaded == "1000x1100", f"built-in aerial photo loads ({loaded})")
    check(True, "built-in aerial photo with attribution is shown on the site map")
    # The seeded site shapes are the exact building outlines (polygons), not rectangles.
    shape = tid(page, "map-area-widmermatte-school").locator("polygon").first
    expect(shape).to_be_visible()
    before = shape.get_attribute("points") or ""
    expect(tid(page, "map-area-arena-school").locator("polygon").first).to_be_visible()
    expect(tid(page, "map-area-playground").locator("polygon").first).to_be_visible()
    tid(page, "map-edit").click()
    box = shape.bounding_box()
    # The centre of the Widmermatte bounding box lies inside its outline.
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] / 2 + 60, box["y"] + box["height"] / 2, steps=6)
    page.mouse.up()
    expect(shape).not_to_have_attribute("points", before)
    after = shape.get_attribute("points") or ""
    first_before = [float(v) for v in before.split()[0].split(",")]
    first_after = [float(v) for v in after.split()[0].split(",")]
    check(first_after[0] > first_before[0], f"polygon outline moved on the grid by dragging ({first_before} -> {first_after})")
    # The ±5° buttons turn the selected shape and reset it to 0°.
    group = tid(page, "map-area-widmermatte-school").locator("g").first
    expect(group).not_to_have_attribute("transform", re.compile(r"rotate"))
    tid(page, "map-rotate-right").click()
    expect(group).to_have_attribute("transform", re.compile(r"^rotate\(5 "))
    tid(page, "map-rotate-reset").click()
    expect(group).not_to_have_attribute("transform", re.compile(r"rotate"))
    check(True, "outline shape turns by +5° and resets to 0°")
    tid(page, "map-edit").click()
    tid(page, "map-mode-heat").click()
    expect(tid(page, "map-legend-heat")).to_be_visible()
    heat_style = tid(page, "map-area-arena-school").locator("polygon").first.get_attribute("style") or ""
    check("fill:" in heat_style and "fill-opacity: 0.62" in heat_style, f"heat map colours an area by photo coverage ({heat_style})")
    tid(page, "map-mode-status").click()
    expect(tid(page, "map-legend").locator("li")).to_have_count(9)
    tid(page, "map-area-arena-school").click()
    expect(page.locator("h1")).to_have_text("Schulhaus Arena")
    check(True, "legend lists nine statuses; heat map toggle works; tapping a map area opens it")

    print("5. export")
    page.goto(url + "#/export")
    expect(tid(page, "export-session")).to_contain_text(SESSION)
    expect(tid(page, "export-size")).not_to_be_empty()
    size_text = tid(page, "export-size").inner_text()
    tid(page, "export-start").click()
    expect(tid(page, "export-download")).to_be_visible()
    with page.expect_download() as info:
        tid(page, "export-download").click()
    download = info.value
    check(download.suggested_filename == f"{SESSION}.zip", f"download is named {SESSION}.zip")
    target = OUT / f"{SESSION}.zip"
    download.save_as(str(target))
    check(target.stat().st_size > 0, f"archive saved to {target.relative_to(APP)} ({target.stat().st_size} bytes; size shown before export: {size_text.splitlines()[0]})")

    # The same session again with resized images: re-encoded JPEGs, originals stay in the app.
    tid(page, "export-mode").select_option("resized")
    expect(tid(page, "export-ready")).to_have_count(0)
    tid(page, "export-start").click()
    expect(tid(page, "export-download")).to_be_visible()
    with page.expect_download() as info:
        tid(page, "export-download").click()
    resized = OUT / f"{SESSION}_resized.zip"
    info.value.save_as(str(resized))
    verify_resized_archive(resized, photos)
    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("2")

    check(problems == [], f"no console errors in the first context {problems}")
    context.close()
    return target


def verify_resized_archive(path: Path, photos: list[bytes]) -> None:
    originals = {hashlib.sha256(p).hexdigest() for p in photos}
    with zipfile.ZipFile(path) as z:
        root = f"{SESSION}/"
        manifest = json.loads(z.read(root + "manifest.json"))
        check(manifest["imageExport"] == {"mode": "resized", "maxLongEdgePx": 2560, "jpegQuality": 0.85},
              "resized export is declared in the manifest")
        records = json.loads(z.read(root + "metadata/photos.json"))
        for r in records:
            data = z.read(root + r["path"])
            check(data[:2] == b"\xff\xd8" and r["mime"] == "image/jpeg" and r["path"].endswith(".jpg"), f"{r['path']} is a re-encoded JPEG")
            check(hashlib.sha256(data).hexdigest() == r["sha256"] and len(data) == r["bytes"], "  checksum and size describe the exported bytes")
            check(r["sha256"] not in originals, "  differs from the original file")
            check((r["width"], r["height"]) in ((640, 480), (480, 640)), "  small images are not enlarged")
        corrections = json.loads(z.read(root + "corrections/corrections.json"))
        check(corrections[0]["photoPaths"][0].endswith("_1.jpg"), "reference photo was re-encoded as JPEG too")
        check(len(manifest["photoIndex"]) == 3 and z.testzip() is None, "resized archive is complete and passes the CRC check")


def make_padded_jpeg(label: str, color: tuple[int, int, int], target_bytes: int) -> bytes:
    """A valid JPEG of a chosen size: comment segments after SOI carry the padding."""
    base = make_jpeg(640, 480, label, color)
    out = bytearray(base[:2])
    remaining = target_bytes - len(base)
    while remaining > 4:
        n = min(65533, remaining - 4)
        out += b"\xff\xfe" + struct.pack(">H", n + 2) + os.urandom(n)
        remaining -= n + 4
    out += base[2:]
    return bytes(out)


def split_export_roundtrip(browser, url: str) -> None:
    print("10. split export in the browser (3 photos of 4.2 MB, 10 MB parts)")
    mib = 1024 * 1024
    big = [make_padded_jpeg(f"big {i}", (60 + 60 * i, 120, 200 - 50 * i), int(4.2 * mib)) for i in range(3)]
    hashes = {hashlib.sha256(b).hexdigest() for b in big}
    context, page, problems = new_context(browser)
    page.goto(url)
    tid(page, "tab-scan").click()
    tid(page, "session-name").fill("Split_Test")
    tid(page, "session-start").click()
    tid(page, "active-area").click()
    tid(page, "active-area-opt-playground").click()
    tid(page, "library-input").set_input_files(
        [{"name": f"big{i}.jpg", "mimeType": "image/jpeg", "buffer": b} for i, b in enumerate(big)]
    )
    expect(tid(page, "session-photo-count")).to_have_text("3", timeout=60_000)

    page.goto(url + "#/export")
    tid(page, "export-part-size").select_option("10")
    tid(page, "export-start").click()
    expect(tid(page, "export-part")).to_have_count(2)
    check(True, "plan shows two parts for 12.6 MB of photos with a 10 MB limit")
    parts: list[Path] = []
    for index in (1, 2):
        name = f"Split_Test_part0{index}of02.zip"
        tid(page, f"export-build-{index}").click()
        expect(tid(page, "export-ready").locator("h2")).to_have_text(name, timeout=60_000)
        with page.expect_download() as info:
            tid(page, "export-download").click()
        check(info.value.suggested_filename == name, f"part {index} is named {name}")
        parts.append(OUT / name)
        info.value.save_as(str(parts[-1]))
    check(problems == [], f"no console errors while exporting parts {problems}")
    context.close()

    carried: set[str] = set()
    for index, path in enumerate(parts, start=1):
        check(path.stat().st_size <= 10 * mib, f"part {index} is {path.stat().st_size} bytes, within 10 MB")
        with zipfile.ZipFile(path) as z:
            check(z.testzip() is None, f"part {index} passes the CRC check")
            manifest = json.loads(z.read("Split_Test/manifest.json"))
            check(manifest["part"] == {"index": index, "total": 2} and manifest["counts"]["photos"] == 3,
                  f"part {index} describes the whole session (3 photos)")
            mine = [e for e in manifest["photoIndex"] if e["part"] == index]
            images = [n for n in z.namelist() if n.endswith(".jpg")]
            check(sorted(images) == sorted("Split_Test/" + e["path"] for e in mine), f"part {index} holds exactly its {len(mine)} image(s)")
            for e in mine:
                check(hashlib.sha256(z.read("Split_Test/" + e["path"])).hexdigest() == e["sha256"], f"  {e['path']} matches its checksum")
                carried.add(e["sha256"])
    check(carried == hashes, "the parts together carry all three original files, byte for byte")

    context, page, problems = new_context(browser)
    page.goto(url + "#/import")
    tid(page, "import-input").set_input_files([str(p) for p in parts])
    expect(tid(page, "import-ok")).to_have_count(2, timeout=60_000)
    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("3")
    check(problems == [], "both parts import into a fresh context and restore 3 photos")
    context.close()
    for path in parts:
        path.unlink()


def live_camera_and_sensors(browser, url: str, photo: bytes) -> None:
    print("11. live camera, phone-camera button and sensors (fake camera, emulated position)")
    # Chrome answers DeviceOrientationEvent.requestPermission() from its sensor permissions.
    context, page, problems = new_context(
        browser,
        permissions=["geolocation", "accelerometer", "gyroscope", "magnetometer"],
        geolocation={"latitude": 10.0, "longitude": 20.0, "accuracy": 7},
    )
    cdp = context.new_cdp_session(page)

    def turn_to(alpha: float) -> None:
        # Each change delivers a fresh orientation event, like a phone that is being moved.
        cdp.send("DeviceOrientation.setDeviceOrientationOverride", {"alpha": alpha, "beta": 80, "gamma": 2})

    page.goto(url)
    tid(page, "tab-scan").click()
    tid(page, "session-name").fill("Live_Test")
    tid(page, "session-start").click()
    tid(page, "active-area").click()
    tid(page, "active-area-opt-turnhalle").click()
    # The override has to exist before the page starts listening to the sensor.
    turn_to(30)
    tid(page, "sensors-enable").click()
    expect(tid(page, "sensor-gps")).to_have_attribute("data-status", "ok")
    expect(tid(page, "sensor-gps")).to_contain_text("10.00000, 20.00000 ±7 m")
    expect(tid(page, "sensor-orientation")).to_have_attribute("data-status", "ok")
    check(True, "sensor panel shows the emulated position and orientation after Enable sensors")

    tid(page, "capture-live").click()
    expect(tid(page, "shutter")).to_be_enabled()
    turn_to(31)
    tid(page, "shutter").click()
    expect(tid(page, "live-camera")).to_contain_text("1 taken")
    tid(page, "camera-close").click()
    expect(tid(page, "session-photo-count")).to_have_text("1")
    check(True, "live camera opened on the fake device and the shutter stored a photo")

    turn_to(32)
    with page.expect_file_chooser() as chooser:
        tid(page, "capture-native").click()
    chooser.value.set_files([{"name": "IMG_0001.jpg", "mimeType": "image/jpeg", "buffer": photo}])
    expect(tid(page, "session-photo-count")).to_have_text("2")

    page.goto(url + "#/export")
    tid(page, "export-start").click()
    with page.expect_download() as info:
        tid(page, "export-download").click()
    path = OUT / "Live_Test.zip"
    info.value.save_as(str(path))
    with zipfile.ZipFile(path) as z:
        records = {r["capture"]["mode"]: r for r in json.loads(z.read("Live_Test/metadata/photos.json"))}
        manifest = json.loads(z.read("Live_Test/manifest.json"))
    path.unlink()
    check(set(records) == {"live", "native"}, "archive holds one live and one native photo")
    live, native = records["live"], records["native"]
    check(live["capture"]["sensorTiming"] == "at_shutter" and native["capture"]["sensorTiming"] == "before_capture",
          "sensor timing: at_shutter for live, before_capture for native")
    expected_gps = {"lat": 10.0, "lon": 20.0, "altitudeM": None, "accuracyM": 7, "altitudeAccuracyM": None, "source": "device"}
    check(live["gps"] == expected_gps and native["gps"] == expected_gps, f"both photos carry the device position {live['gps']}")
    check(live["tilt"] == {"alpha": 31, "beta": 80, "gamma": 2, "source": "device", "screenAngle": 0}, f"live photo carries the orientation at the shutter {live['tilt']}")
    check(native["tilt"] == {"alpha": 32, "beta": 80, "gamma": 2, "source": "device", "screenAngle": 0}, f"native photo carries the orientation at the button press {native['tilt']}")
    check(live["sensorStatus"] == {"gps": "ok", "orientation": "ok"}, "sensor status ok / ok")
    check(live["heading"] is None or live["heading"]["source"] == "device", f"heading is device-measured or absent, never invented: {live['heading']}")
    check(live["width"] and live["height"] and live["bytes"] > 0, f"live photo: {live['width']} x {live['height']}, {live['bytes']} bytes, {live['mime']}")
    check(native["sha256"] == hashlib.sha256(photo).hexdigest(), "native photo is stored byte for byte")
    check(manifest["session"]["endedAt"] is None, "a running session is exported with endedAt null")
    check(problems == [], f"no console errors with camera and sensors {problems}")
    context.close()

    # Same flow with location and motion access refused: the photo must carry null plus the reason.
    # Granting only an unrelated permission makes Chrome refuse every other one.
    context, page, problems = new_context(browser, permissions=["notifications"])
    page.goto(url)
    tid(page, "tab-scan").click()
    tid(page, "session-start").click()
    tid(page, "active-area").click()
    tid(page, "active-area-opt-turnhalle").click()
    tid(page, "sensors-enable").click()
    expect(tid(page, "sensor-gps")).to_have_attribute("data-status", "denied")
    with page.expect_file_chooser() as chooser:
        tid(page, "capture-native").click()
    chooser.value.set_files([{"name": "IMG_0002.jpg", "mimeType": "image/jpeg", "buffer": photo}])
    expect(tid(page, "session-photo-count")).to_have_text("1")
    tid(page, "recent-photos").locator("a").first.click()
    expect(tid(page, "photo-gps-status")).to_have_text("Permission denied")
    expect(tid(page, "photo-orientation-status")).to_have_text("Permission denied")
    expect(tid(page, "photo-sensors")).not_to_contain_text("device")
    check(True, "with location and motion access denied the photo has no values, only the reasons")
    check(problems == [], f"no console errors with denied sensors {problems}")
    context.close()


def verify_archive(path: Path, photos: list[bytes], reference: bytes) -> str:
    print("6. archive contents (Python zipfile)")
    with zipfile.ZipFile(path) as z:
        check(z.testzip() is None, "ZIP passes the CRC check")
        names = z.namelist()
        root = f"{SESSION}/"
        check(all(n.startswith(root) for n in names), "all entries live under one root folder")
        for required in ("manifest.json", "README.md", "metadata/areas.json", "metadata/photos.json",
                         "metadata/measurements.json", "corrections/corrections.json"):
            check(root + required in names, f"contains {required}")
        manifest = json.loads(z.read(root + "manifest.json"))
        check(manifest["format"] == "school-twin-scan" and manifest["formatVersion"] == "1.3.0", "manifest format and version")
        check(manifest["counts"] == {"areas": 14, "photos": 2, "measurements": 1, "corrections": 1},
              f"manifest counts {manifest['counts']}")
        check(manifest["part"] == {"index": 1, "total": 1}, "single part")
        check(manifest["session"]["name"] == SESSION and manifest["session"]["endedAt"] is not None, "session name and end time")
        check(manifest["imageExport"] == {"mode": "original", "maxLongEdgePx": None, "jpegQuality": None}, "original image export")

        areas = json.loads(z.read(root + "metadata/areas.json"))
        records = json.loads(z.read(root + "metadata/photos.json"))
        measurements = json.loads(z.read(root + "metadata/measurements.json"))
        corrections = json.loads(z.read(root + "corrections/corrections.json"))
        check((len(areas), len(records), len(measurements), len(corrections)) == (14, 2, 1, 1), "record counts equal the manifest")

        expected = {hashlib.sha256(p).hexdigest() for p in photos}
        check({r["sha256"] for r in records} == expected, "photo checksums equal the SHA-256 of the files that were picked")
        for r in records:
            data = z.read(root + r["path"])
            check(hashlib.sha256(data).hexdigest() == r["sha256"] and len(data) == r["bytes"], f"{r['path']} is byte-identical")
            check(z.getinfo(root + r["path"]).compress_type == zipfile.ZIP_STORED, "  stored uncompressed (method 0)")
            check(r["capture"] == {"mode": "library", "sensorTiming": "none"}, "  capture mode library, no sensor timing")
            check(r["gps"] is None and r["heading"] is None and r["tilt"] is None, "  sensor values are null")
            check(r["sensorStatus"] == {"gps": "not_requested", "orientation": "not_requested"}, "  sensor status not_requested")
            check(r["areaId"] == "arena-school" and r["path"].startswith("exterior/arena-school/"), "  filed under exterior/arena-school")
            check((r["width"], r["height"]) in ((640, 480), (480, 640)), "  pixel size read from the file")
        check(len(manifest["photoIndex"]) == 3, "photoIndex lists 2 photos and 1 correction photo")
        correction = corrections[0]
        check(correction["status"] == "pending" and correction["measurementIds"] == [measurements[0]["id"]], "correction links the measurement")
        ref_path = correction["photoPaths"][0]
        check(ref_path == f"corrections/photos/{correction['id']}_1.png", f"reference photo path {ref_path}")
        check(z.read(root + ref_path) == reference, "reference photo is byte-identical")
        m = measurements[0]
        check((m["objectLabel"], m["quantity"], m["value"], m["unit"], m["origin"]) == ("door", "height", 198, "cm", "user_measured"), "measurement record")
        check(m["sessionId"] == manifest["session"]["id"], "measurement belongs to the session")
        check(z.getinfo(root + "manifest.json").compress_type == zipfile.ZIP_DEFLATED, "JSON is deflated")
        scanning = [a["id"] for a in areas if a["status"] == "scanning"]
        check(scanning == ["arena-school"], "area status scanning travels in areas.json")
        return correction["id"]


def import_into_fresh_context(browser, url: str, archive: Path, correction_id: str, glb: bytes) -> None:
    print("7. import into a fresh browser context")
    context, page, problems = new_context(browser, "light")
    page.goto(url)
    expect(tid(page, "total-photos")).to_have_text("0")
    check(True, "fresh context starts empty")

    page.goto(url + "#/import")
    tid(page, "import-input").set_input_files(str(archive))
    expect(tid(page, "import-ok")).to_contain_text("Added: 2 photos, 1 measurements, 1 corrections")
    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("2")
    expect(tid(page, "total-measurements")).to_have_text("1")
    expect(tid(page, "total-corrections")).to_have_text("1")
    expect(tid(page, "status-count-scanning")).to_have_text("1")
    check(True, "import restored 2 photos, 1 measurement, 1 correction and the area status")

    tid(page, "tab-scan").click()
    page.get_by_role("link", name=SESSION).click()
    expect(tid(page, "session-photo")).to_have_count(2)
    tid(page, "session-photo").first.click()
    expect(page.locator(".photo-frame img")).to_be_visible()
    expect(tid(page, "photo-gps-status")).to_have_text("Not enabled")
    check(True, "imported session shows both photos; photo detail renders the image")

    tid(page, "manual-toggle").click()
    tid(page, "manual-lat").fill("12.3456")
    tid(page, "manual-lon").fill("65,4321")
    tid(page, "manual-heading").fill("90")
    tid(page, "manual-save").click()
    expect(tid(page, "photo-gps-status")).to_have_text("Entered by hand")
    expect(tid(page, "photo-sensors")).to_contain_text("12.345600, 65.432100")
    check(True, "manual GPS and heading are stored and marked as entered by hand")

    page.goto(url + "#/import")
    tid(page, "import-input").set_input_files(str(archive))
    expect(tid(page, "import-ok")).to_contain_text("Added: 0 photos")
    tid(page, "import-input").set_input_files(
        [{"name": "Some_Other_Export.zip", "mimeType": "application/zip", "buffer": make_foreign_zip()}]
    )
    expect(tid(page, "import-error")).to_contain_text("not a School Twin scan archive")
    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("2")
    check(True, "second import adds nothing; a foreign ZIP is refused with a clear message")

    print("8. progress pack and model viewer")
    page.goto(url + "#/import")
    tid(page, "import-input").set_input_files(
        [{"name": "School_Progress_2026-12-18.zip", "mimeType": "application/zip",
          "buffer": make_progress_pack(correction_id, glb)}]
    )
    expect(tid(page, "import-ok").first).to_contain_text("Stored: 1 models")
    page.goto(url + "#/areas/arena-school")
    expect(tid(page, "area-status")).to_have_value("stage1_draft_ready")
    expect(page.locator(".quote")).to_have_text("Roof photos missing.")
    page.goto(url + f"#/corrections/{correction_id}")
    expect(tid(page, "c-status")).to_have_value("completed")
    expect(tid(page, "c-resolution")).to_have_text("Door set to 1.98 m.")
    tid(page, "tab-home").click()
    expect(tid(page, "total-photos")).to_have_text("2")
    check(True, "progress pack set the area status, pipeline note and correction result; photos untouched")

    page.goto(url + "#/viewer/arena-school")
    expect(tid(page, "viewer-stage")).to_have_attribute("data-state", "ready")
    expect(tid(page, "viewer-canvas")).to_be_visible()
    expect(tid(page, "viewer-stats")).to_contain_text("12 triangles")
    canvas = tid(page, "viewer-canvas").bounding_box()
    check(canvas["width"] > 300 and canvas["height"] > 200, "stage 1 model from the pack renders in the viewer (1 mesh, 12 triangles)")
    tid(page, "viewer-reset").click()
    page.goto(url + "#/viewer/playground")
    expect(tid(page, "viewer-none")).to_be_visible()
    tid(page, "glb-input").set_input_files([{"name": "loose.glb", "mimeType": "model/gltf-binary", "buffer": glb}])
    expect(tid(page, "viewer-loose").get_by_test_id("viewer-stage")).to_have_attribute("data-state", "ready")
    check(True, "a loose .glb opens from the device; an area without model says so")

    check(problems == [], f"no console errors in the second context {problems}")
    context.close()


def sub_path_and_offline(browser, glb: bytes) -> None:
    print("9. sub-path, manifest, service worker, offline")
    check((DIST / "manifest.webmanifest").is_file() and (DIST / "sw.js").is_file(), "dist/ contains manifest.webmanifest and sw.js")
    tmp = Path(tempfile.mkdtemp(prefix="sts-subpath-"))
    server, url = serve_under_sub_path(tmp)
    try:
        context, page, problems = new_context(browser)
        page.goto(url)
        expect(tid(page, "tab-home")).to_be_visible()
        check(True, f"app loads from the sub-path /{SUB_PATH}/")
        manifest = page.evaluate(
            "fetch(document.querySelector('link[rel=manifest]').href).then(r => r.ok ? r.json() : null)"
        )
        check(manifest is not None and manifest["name"] == "School Twin Scanner", "web manifest is served next to the app")
        check(manifest["start_url"] == "./" and manifest["scope"] == "./", "manifest start_url and scope are relative")
        check(len(manifest["icons"]) == 3, "manifest lists three icons")
        scope = page.evaluate("navigator.serviceWorker.ready.then(r => r.scope)")
        check(scope == url, f"service worker registered with scope {scope}")
        page.evaluate(
            """() => new Promise(resolve => {
                 navigator.serviceWorker.ready.then(reg => {
                   const sw = reg.active;
                   if (sw.state === 'activated') resolve(true);
                   else sw.addEventListener('statechange', () => sw.state === 'activated' && resolve(true));
                 });
               })"""
        )
        page.reload()
        expect(tid(page, "tab-home")).to_be_visible()
        check(page.evaluate("navigator.serviceWorker.controller !== null"), "page is controlled by the service worker after a reload")

        context.set_offline(True)
        page.reload()
        expect(tid(page, "total-photos")).to_have_text("0")
        check(True, "app shell loads offline")
        page.goto(url + "#/viewer")
        tid(page, "glb-input").set_input_files([{"name": "loose.glb", "mimeType": "model/gltf-binary", "buffer": glb}])
        expect(tid(page, "viewer-stage")).to_have_attribute("data-state", "ready")
        check(True, "the lazily loaded 3D viewer chunk is available offline")
        context.set_offline(False)
        check(problems == [], f"no console errors under the sub-path {problems}")
        context.close()
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default="http://localhost:4173/", help="where `npm run preview` serves the build")
    parser.add_argument("--headed", action="store_true", help="show the browser window")
    args = parser.parse_args()
    url = args.url if args.url.endswith("/") else args.url + "/"

    if not (DIST / "index.html").is_file():
        print("dist/ is missing: run `npm run build` first", file=sys.stderr)
        return 2
    OUT.mkdir(parents=True, exist_ok=True)
    photos = [make_jpeg(640, 480, "front", (90, 150, 220)), make_jpeg(480, 640, "side", (220, 170, 90))]
    reference = make_png(320, 200)
    glb = make_glb()

    preview = start_preview(url)
    try:
        with sync_playwright() as p:
            # Chrome's built-in fake camera stands in for a real one; its permission prompt is auto-accepted.
            browser = p.chromium.launch(
                channel="chrome", headless=not args.headed,
                args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
            )
            try:
                print(f"Chrome {browser.version}")
                archive = scan_and_export(browser, url, photos, reference)
                correction_id = verify_archive(archive, photos, reference)
                import_into_fresh_context(browser, url, archive, correction_id, glb)
                sub_path_and_offline(browser, glb)
                split_export_roundtrip(browser, url)
                live_camera_and_sensors(browser, url, photos[0])
            finally:
                browser.close()
    finally:
        stop_preview(preview)
    print(f"\nPASS: {checks_passed} checks")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as error:
        print(f"\nFAIL: {error}", file=sys.stderr)
        sys.exit(1)
