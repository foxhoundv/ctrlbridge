#!/usr/bin/env python3
"""Download the FX listing thumbnails from wing-docs.com into frontend/static/images/fx/."""

import re
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).parent.parent
FX_DATA_PATH = ROOT / "frontend" / "static" / "js" / "fx-data.js"
OUTPUT_DIR = ROOT / "frontend" / "static" / "images" / "fx"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

BASE_URL = "https://wing-docs.com"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; ctrlbridge-image-fetch/1.0)",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}

# The FX listing page embeds one overview thumbnail per effect card in page order.
FX_ID_PATTERN = re.compile(r"\{\s*id:\s*'([^']+)'")
MEDIA_PATTERN = re.compile(
    r'/_next/static/media/(overview_cropped_lead\.[a-f0-9]+\.png)',
    re.IGNORECASE,
)

def fetch_html(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read().decode("utf-8", errors="replace")


def load_fx_ids():
    content = FX_DATA_PATH.read_text(encoding="utf-8")
    return FX_ID_PATTERN.findall(content)


def load_thumbnail_urls():
    html = fetch_html(f"{BASE_URL}/fx")
    media_files = list(dict.fromkeys(MEDIA_PATTERN.findall(html)))
    return [f"{BASE_URL}/_next/static/media/{filename}" for filename in media_files]

def download_image(img_url, dest_path):
    req = urllib.request.Request(img_url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = resp.read()
    with open(dest_path, "wb") as f:
        f.write(data)
    return len(data)

def main():
    fx_ids = load_fx_ids()
    thumbnail_urls = load_thumbnail_urls()

    if len(fx_ids) != len(thumbnail_urls):
        raise RuntimeError(
            f"FX id count ({len(fx_ids)}) does not match thumbnail count ({len(thumbnail_urls)})"
        )

    ok = []
    failed = []

    for fx_id, img_url in zip(fx_ids, thumbnail_urls):
        dest = OUTPUT_DIR / f"{fx_id}.png"

        try:
            size = download_image(img_url, dest)
            print(f"  [ok]   {fx_id} — {size // 1024} KB")
            ok.append(fx_id)
        except Exception as e:
            print(f"  [FAIL] {fx_id}: image download error — {e}")
            failed.append((fx_id, str(e)))

        time.sleep(0.3)  # polite rate limit

    print(f"\nDone: {len(ok)} ok, {len(failed)} failed")
    if failed:
        print("Failed:")
        for fx_id, reason in failed:
            print(f"  {fx_id}: {reason}")

if __name__ == "__main__":
    main()
