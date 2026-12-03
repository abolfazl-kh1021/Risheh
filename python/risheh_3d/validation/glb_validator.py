"""GLB structural validator — Python twin of the server-side TS validator.

Checks container signature, version, JSON chunk, meshes/vertices/faces,
materials, embedded textures, external buffer references and bounds.

The two-concepts rule applies here as well:
    file validity ≠ reconstruction accuracy.
"""

from __future__ import annotations

import json
import struct
from pathlib import Path

GLB_MAGIC = 0x46546C67  # "glTF"
CHUNK_JSON = 0x4E4F534A


def validate_glb(path_or_bytes) -> dict:
    if isinstance(path_or_bytes, (bytes, bytearray)):
        buf = bytes(path_or_bytes)
    else:
        buf = Path(path_or_bytes).read_bytes()

    report = {
        "valid": False,
        "errors": [],
        "warnings": [],
        "fileBytes": len(buf),
        "gltfVersion": None,
        "generator": None,
        "meshCount": 0,
        "primitiveCount": 0,
        "vertexCount": 0,
        "faceCount": 0,
        "materialCount": 0,
        "textureCount": 0,
        "boundsMin": None,
        "boundsMax": None,
        "externalBufferUris": [],
    }

    if len(buf) < 20:
        report["errors"].append("file too small to be a GLB")
        return report

    magic, version, total = struct.unpack_from("<III", buf, 0)
    if magic != GLB_MAGIC:
        report["errors"].append("missing glTF magic — not a GLB container")
        return report
    report["gltfVersion"] = version
    if version != 2:
        report["errors"].append(f"glTF version must be 2, got {version}")
        return report
    if total > len(buf):
        report["errors"].append("declared length exceeds file size (truncated file)")

    chunk_len, chunk_type = struct.unpack_from("<II", buf, 12)
    if chunk_type != CHUNK_JSON:
        report["errors"].append("first chunk is not JSON")
        return report

    try:
        gltf = json.loads(buf[20 : 20 + chunk_len].decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        report["errors"].append("JSON chunk is not decodable")
        return report

    report["generator"] = (gltf.get("asset") or {}).get("generator")
    meshes = gltf.get("meshes") or []
    accessors = gltf.get("accessors") or []
    report["meshCount"] = len(meshes)
    report["materialCount"] = len(gltf.get("materials") or [])
    report["textureCount"] = len(gltf.get("images") or [])

    if not meshes:
        report["errors"].append("no meshes in the model")

    mins, maxs = [], []
    for mesh in meshes:
        for prim in mesh.get("primitives") or []:
            report["primitiveCount"] += 1
            attrs = prim.get("attributes") or {}
            pos = accessors[attrs["POSITION"]] if "POSITION" in attrs and attrs["POSITION"] < len(accessors) else None
            if not pos or not pos.get("count"):
                report["errors"].append(f"mesh '{mesh.get('name', '?')}' lacks a valid POSITION accessor")
                continue
            report["vertexCount"] += pos["count"]
            mode = prim.get("mode", 4)
            if mode == 4:
                idx_acc = prim.get("indices")
                idx = accessors[idx_acc] if idx_acc is not None and idx_acc < len(accessors) else None
                report["faceCount"] += (idx["count"] if idx and idx.get("count") else pos["count"]) // 3
            if pos.get("min") and pos.get("max"):
                mins.append(pos["min"])
                maxs.append(pos["max"])

    if mins and maxs:
        report["boundsMin"] = [min(m[i] for m in mins) for i in range(min(3, len(mins[0])))]
        report["boundsMax"] = [max(m[i] for m in maxs) for i in range(min(3, len(maxs[0])))]

    for b in gltf.get("buffers") or []:
        if b.get("uri"):
            report["externalBufferUris"].append(b["uri"])
    if report["externalBufferUris"]:
        report["errors"].append("GLB references external .bin buffers (must be embedded)")

    if report["textureCount"] == 0:
        report["warnings"].append("no textures — model will render as raw material")
    if report["vertexCount"] and not report["faceCount"]:
        report["warnings"].append("vertices but no triangle faces")

    report["valid"] = (
        not report["errors"] and report["meshCount"] > 0 and report["vertexCount"] > 0
    )
    return report
