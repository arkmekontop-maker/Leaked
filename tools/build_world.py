"""Convert Natural Earth 110m countries GeoJSON into a compact JS bundle for LeakedWiki.site.

Usage: python tools/build_world.py <input.geojson> [output.js]
Source data: Natural Earth (public domain) via nvkelso/natural-earth-vector.
"""
import json
import sys
from pathlib import Path


def round_ring(ring):
    out = []
    for point in ring:
        lng = round(max(-180.0, min(180.0, float(point[0]))), 3)
        lat = round(max(-85.0, min(85.0, float(point[1]))), 3)
        if not out or out[-1] != [lng, lat]:
            out.append([lng, lat])
    return out


def main():
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "data" / "world.js"
    data = json.loads(src.read_text(encoding="utf-8"))
    features = []
    for feature in data["features"]:
        geom = feature.get("geometry") or {}
        name = feature.get("properties", {}).get("NAME") or feature.get("properties", {}).get("ADMIN") or "Unknown"
        if geom.get("type") == "Polygon":
            polys = [geom["coordinates"]]
        elif geom.get("type") == "MultiPolygon":
            polys = geom["coordinates"]
        else:
            continue
        clean_polys = []
        main_bbox = None
        largest = -1.0
        for poly in polys:
            rings = [round_ring(r) for r in poly]
            rings = [r for r in rings if len(r) >= 4]
            if not rings:
                continue
            outer = rings[0]
            xs = [p[0] for p in outer]
            ys = [p[1] for p in outer]
            bbox = [min(xs), min(ys), max(xs), max(ys)]
            area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1])
            if area > largest:
                largest = area
                main_bbox = bbox
            clean_polys.append(rings)
        if not clean_polys:
            continue
        label = [round((main_bbox[0] + main_bbox[2]) / 2, 2), round((main_bbox[1] + main_bbox[3]) / 2, 2)]
        features.append({"name": name, "label": label, "polys": clean_polys})
    payload = "window.ATLAS_WORLD=" + json.dumps(features, separators=(",", ":"), ensure_ascii=False) + ";\n"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(payload, encoding="utf-8")
    points = sum(len(r) for f in features for p in f["polys"] for r in p)
    print(f"wrote {dst} ({dst.stat().st_size // 1024} KB, {len(features)} countries, {points} points)")


if __name__ == "__main__":
    main()
