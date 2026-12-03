"""Geometry primitives for the Risheh procedural generators.

Everything here builds REAL meshes (vertices + faces, closed where it
matters) with explicit UV control, because the product photograph must
land on the correct surface without stretching. Uses only numpy +
trimesh — no shapely/extrude dependency.

glTF UV convention handled here: texture v = 0 is the TOP of the image,
so any "v grows upward" mapping must be flipped (v = 1 - up) or photos
appear upside-down on the mesh.
"""

from __future__ import annotations

import math

import numpy as np
import trimesh


def pbr_visual(uv=None, image=None, color=None, roughness=0.85, metallic=0.0, double_sided=True):
    """TextureVisuals with an explicit PBR material.

    Trimesh's implicit default exports metallicFactor = 1.0, which renders
    nearly black under model-viewer's neutral environment. Every Risheh
    material goes through this helper so the artwork photo shows with
    honest matte shading (artwork is paint/paper/clay, not metal).
    """
    material = trimesh.visual.material.PBRMaterial(
        baseColorTexture=image,
        baseColorFactor=[1.0, 1.0, 1.0, 1.0] if image is not None else ([c / 255.0 for c in color] + [1.0] if color else [1.0, 1.0, 1.0, 1.0]),
        roughnessFactor=float(roughness),
        metallicFactor=float(metallic),
        doubleSided=bool(double_sided),
    )
    return trimesh.visual.texture.TextureVisuals(uv=uv, image=image, material=material)


def box_with_face_texture(extents, image=None, face="+z", uv_inset=0.0):
    """Build an axis-aligned box whose chosen ±z face carries the texture.

    The artwork photo lands on the chosen face un-stretched (full UV
    window). Non-textured faces sample a solid tone from the same image
    (their UVs collapse onto one corner pixel) so no artwork leaks onto
    the sides — a deliberate, documented simplification.

    extents : (dx, dy, dz)
    uv_inset: shrink the UV window (0..0.45) to fake a printed margin
    """
    dx, dy, dz = (float(v) for v in extents)
    hx, hy, hz = dx / 2.0, dy / 2.0, dz / 2.0

    # 8 corners
    v = np.array(
        [
            [-hx, -hy, -hz],
            [+hx, -hy, -hz],
            [+hx, +hy, -hz],
            [-hx, +hy, -hz],
            [-hx, -hy, +hz],
            [+hx, -hy, +hz],
            [+hx, +hy, +hz],
            [-hx, +hy, +hz],
        ],
        dtype=np.float64,
    )
    faces = np.array(
        [
            [0, 3, 2], [0, 2, 1],  # bottom (-z)  ✓ outward
            [4, 5, 6], [4, 6, 7],  # top (+z)
            [0, 1, 5], [0, 5, 4],  # back (-y)
            [3, 7, 6], [3, 6, 2],  # front (+y)
            [0, 4, 7], [0, 7, 3],  # left (-x)
            [1, 2, 6], [1, 6, 5],  # right (+x)
        ],
        dtype=np.int64,
    )

    face_index = (4, 5, 6, 7) if face == "+z" else (0, 1, 2, 3)
    if face not in ("+z", "-z"):
        raise ValueError("this helper textures ±z faces only (the artwork face)")

    lo, hi = uv_inset, 1.0 - uv_inset
    # corners (in listed order): (-x,-y) (+x,-y) (+x,+y) (-x,+y)
    # glTF v is TOP-DOWN: v=lo → image top → must sit at +y (model up)
    uv_face = np.array([[lo, hi], [hi, hi], [hi, lo], [lo, lo]], dtype=np.float64)

    uv = np.zeros((8, 2), dtype=np.float64)
    for slot, corner in enumerate(face_index):
        uv[corner] = uv_face[slot]

    mesh = trimesh.Trimesh(vertices=v, faces=faces, process=False)
    mesh.visual = pbr_visual(uv=uv, image=image)
    return mesh


def prism_from_profile(profile_xz, length):
    """Extrude a closed 2D profile (N×2, CCW in the X/Z plane) along +Y.

    Profile coordinates map (x → X width, y → Z height); the extrusion
    direction is Y. The result is centered on the extrusion axis by the
    caller. Used for beveled frame bars: the profile is the bar's
    cross-section (outer face → bevel slope → inner face) and ``length``
    is the run. Normals are fixed automatically (closed prism).
    """
    profile = np.asarray(profile_xz, dtype=np.float64)
    n = len(profile)
    ring_a = np.hstack([profile[:, :1], np.zeros((n, 1)), profile[:, 1:2]])  # y=0
    ring_b = np.hstack([profile[:, :1], np.full((n, 1), float(length)), profile[:, 1:2]])  # y=length
    verts = np.vstack([ring_a, ring_b])

    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, n + j])
        faces.append([i, n + j, n + i])
    for i in range(1, n - 1):  # fan caps (profiles used here are convex)
        faces.append([0, i, i + 1])            # cap at y=0
        faces.append([n, n + i + 1, n + i])    # cap at y=length

    mesh = trimesh.Trimesh(
        vertices=verts, faces=np.array(faces, dtype=np.int64), process=False
    )
    mesh.fix_normals()
    return mesh


def _swap_axes(a, b):
    t = np.eye(4)
    t[a, a], t[b, b] = 0.0, 0.0
    t[a, b], t[b, a] = 1.0, 1.0
    return t


def rot_z(angle):
    c, s = np.cos(angle), np.sin(angle)
    return np.array(
        [[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=np.float64
    )


def revolve_profile(profile_rz, sections=64, uv_cylindrical=True):
    """Revolve an (r, z) polyline around the Z axis into a shell mesh.

    uv_cylindrical: u = angle/2π, v = 1 - normalized z (glTF top-down),
    so a product photo wraps the body (pottery) without stretching.
    """
    pts = [(float(r), float(z)) for r, z in profile_rz]
    n = len(pts)
    ring_count = sections + 1
    verts = np.zeros((n * ring_count, 3), dtype=np.float64)
    uv = np.zeros((n * ring_count, 2), dtype=np.float64)

    z_min = min(z for _, z in pts)
    z_max = max(z for _, z in pts)
    span = (z_max - z_min) or 1.0

    for i in range(sections + 1):
        theta = 2 * math.pi * (i / sections)
        c, s = math.cos(theta), math.sin(theta)
        for k, (r, z) in enumerate(pts):
            idx = k * ring_count + i
            verts[idx] = [r * c, r * s, z]
            if uv_cylindrical:
                uv[idx] = [i / sections, 1.0 - (z - z_min) / span]
            else:
                uv[idx] = [i / sections, k / max(1, n - 1)]

    faces = []
    for k in range(n - 1):
        for i in range(sections):
            a = k * ring_count + i
            b = k * ring_count + i + 1
            c2 = (k + 1) * ring_count + i + 1
            d = (k + 1) * ring_count + i
            faces.append([a, b, c2])
            faces.append([a, c2, d])

    mesh = trimesh.Trimesh(
        vertices=verts, faces=np.array(faces, dtype=np.int64), process=False
    )
    mesh.visual = trimesh.visual.texture.TextureVisuals(uv=uv)
    return mesh


def cap_disc(radius, z, sections=64, flip=False, uv_center=(0.5, 0.5), uv_radius=0.5):
    """A circular cap (triangle fan) at height z, UVs mapped to a disc window.

    Winding faces +z by default (flip=True faces −z, e.g. plate bottoms).
    UV v is flipped for the glTF top-down convention (disc top = image top).
    """
    verts = [[0.0, 0.0, z]]
    uv = [[uv_center[0], uv_center[1]]]
    for i in range(sections):
        theta = 2 * math.pi * i / sections
        verts.append([radius * math.cos(theta), radius * math.sin(theta), z])
        uv.append(
            [
                uv_center[0] + uv_radius * math.cos(theta),
                uv_center[1] - uv_radius * math.sin(theta),
            ]
        )
    faces = []
    for i in range(1, sections):
        faces.append([0, i, i + 1] if not flip else [0, i + 1, i])
    faces.append([0, sections, 1] if not flip else [0, 1, sections])
    mesh = trimesh.Trimesh(
        vertices=np.array(verts, dtype=np.float64),
        faces=np.array(faces, dtype=np.int64),
        process=False,
    )
    mesh.visual = trimesh.visual.texture.TextureVisuals(uv=np.array(uv, dtype=np.float64))
    return mesh
