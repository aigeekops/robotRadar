"""Check built entry URLs and all model assets without network access."""
import json
import gzip
import hashlib
import struct
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
base = sys.argv[1] if len(sys.argv) > 1 else "/"
assert base == "./" or (base.startswith("/") and base.endswith("/")), base

class EntryParser(HTMLParser):
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        value = attrs.get("src") if tag == "script" else attrs.get("href") if tag == "link" else None
        if not value or urlsplit(value).scheme or value.startswith("//"):
            return
        path = unquote(urlsplit(value).path)
        assert path.startswith(base), f"Wrong Pages base: {value}"
        assert (DIST / path[len(base):]).is_file(), f"Missing entry asset: {value}"

EntryParser().feed((DIST / "index.html").read_text())
models = json.loads((DIST / "robots/manifest.json").read_text())
meshes = 0
checked_sidecars = set()
for model in models:
    for width in (256, 640):
        preview = DIST / "previews" / f"{model['id']}-{width}.webp"
        with preview.open("rb") as image:
            header = image.read(12)
        assert header[:4] == b"RIFF" and header[8:] == b"WEBP", preview
    folder = DIST / "robots" / model["id"]
    root = ET.parse(folder / "robot.urdf").getroot()
    for mesh in root.findall(".//mesh"):
        filename = mesh.get("filename")
        assert filename and (DIST / filename.lstrip("/")).is_file(), filename
        asset = DIST / filename.lstrip("/")
        if asset.suffix.lower() in {".stl", ".dae", ".obj"} and asset not in checked_sidecars:
            sidecar = Path(str(asset) + ".gz")
            assert sidecar.is_file(), f"Compressed mesh missing: {sidecar}"
            with gzip.open(sidecar, "rb") as compressed:
                assert hashlib.sha256(compressed.read()).digest() == hashlib.sha256(asset.read_bytes()).digest(), f"Compressed mesh differs from source: {asset}"
            checked_sidecars.add(asset)
        meshes += 1

for identifier in ("g1", "go2"):
    folder = DIST / "robots" / identifier
    overview = json.loads((folder / "overview" / "provenance.json").read_text())
    pack = folder / "overview" / overview["file"]
    packed_bytes = pack.read_bytes()
    assert pack.name == f"{identifier}-showroom.glb" and packed_bytes[:4] == b"glTF"
    assert hashlib.sha256(packed_bytes).hexdigest() == overview["sha256"]
    json_length, chunk_type = struct.unpack_from("<I4s", packed_bytes, 12)
    assert chunk_type == b"JSON"
    gltf = json.loads(packed_bytes[20:20 + json_length])
    assert {"EXT_meshopt_compression", "KHR_mesh_quantization"} <= set(gltf["extensionsRequired"])
    visuals = ET.parse(folder / "robot.urdf").findall(".//visual/geometry/mesh")
    expected = {Path(mesh.attrib["filename"]).stem for mesh in visuals}
    nodes = [gltf["nodes"][i] for i in gltf["scenes"][0]["nodes"]]
    assert len(nodes) == len(expected) == len(overview["files"])
    if identifier == "g1":
        assert len(expected) == len(visuals)
    packed_nodes = {node["name"]: node["mesh"] for node in nodes}
    assert set(packed_nodes) == expected == {item["name"] for item in overview["files"]}
    for item in overview["files"]:
        original = (folder / item["sourceFile"]).read_bytes()
        assert hashlib.sha256(original).hexdigest() == item["sourceSha256"]
        primitives = gltf["meshes"][packed_nodes[item["name"]]]["primitives"]
        for primitive in primitives:
            for semantic, component_type in (("POSITION", 5122), ("NORMAL", 5120)):
                accessor = gltf["accessors"][primitive["attributes"][semantic]]
                assert accessor["componentType"] == component_type and accessor["normalized"], (pack, semantic)
        indices = sum(gltf["accessors"][p["indices"]]["count"] for p in primitives)
        assert indices == item["triangles"] * 3
        assert 0 < item["triangles"] <= item["sourceTriangles"]
        assert 0 <= item["simplifierErrorMeters"] <= 0.0007

# Validate the files actually loaded by the browser, not an empty legacy directory.
for relative in (
    "vendor/mujoco/mujoco.js",
    "vendor/mujoco/mujoco.wasm",
    "vendor/mujoco/g1-worker.js",
    "vendor/mujoco/profile.json",
    "vendor/mujoco/leap-grasp/worker.js",
    "vendor/mujoco/leap-grasp/runtime.js",
    "vendor/mujoco/leap-grasp/model.xml",
    "vendor/mujoco/leap-grasp/profile.json",
):
    asset = DIST / relative
    assert asset.is_file() and asset.stat().st_size > 0, f"Browser physics asset missing: {relative}"
print(f"Pages build checked: base={base}, models={len(models)}, mesh references={meshes}")
