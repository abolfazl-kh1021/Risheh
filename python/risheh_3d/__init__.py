"""
risheh_3d — Risheh Procedural 3D Product Studio.

A zero-cost, offline, procedural 3D modeling engine for the Risheh
marketplace: real geometry (vertices + faces), real thickness, PBR
materials with the product photograph mapped onto the correct surface,
exported as valid GLB 2.0 scenes organized into named components.

Honesty contract (kept from the project brief):
    A template-generated model is a genuine interactive 3D object — NOT a
    geometrically exact scan of the physical product. Single-photo back
    sides are clearly documented approximations. This package never
    claims photogrammetric accuracy and never touches paid APIs.

Public entry point:
    generate_3d_model(image_path, product_type, parameters, output_path)
"""

from .export.glb_exporter import export_glb
from .generators import GENERATORS
from .generators.base import BaseGenerator
from .validation.glb_validator import validate_glb

__version__ = "1.0.0"

VALID_PRODUCT_TYPES = sorted(GENERATORS.keys())


def generate_3d_model(image_path, product_type, parameters, output_path):
    """Facade required by the Risheh 3D Studio workflow.

    Parameters
    ----------
    image_path : str | None
        Path to the product photograph (PNG/JPG/JPEG/WEBP). May be ``None``
        only for ``imported`` models.
    product_type : str
        One of: framed, flat, plate, textile, pottery, imported
        (case-insensitive; FRAMED_ARTWORK etc. are accepted too).
    parameters : dict
        Generator parameters in centimetres (width, height, depth,
        frame_width, medallion, thickness, …). Unknown keys are ignored.
    output_path : str
        Destination ``.glb`` path.

    Returns
    -------
    dict  — the generation report (meshes, faces, vertices, bounds, params).
    """
    if not isinstance(product_type, str):
        raise TypeError("product_type must be a string")

    ptype = product_type.strip().lower()
    aliases = {
        "framed_artwork": "framed",
        "flat_artwork": "flat",
        "decorative_plate": "plate",
        "textile": "textile",
        "pottery": "pottery",
        "imported": "imported",
        "imported_mesh": "imported",
    }
    ptype = aliases.get(ptype, ptype)
    if ptype not in GENERATORS:
        raise ValueError(
            f"unknown product_type '{product_type}'; expected one of {VALID_PRODUCT_TYPES}"
        )

    params = dict(parameters or {})
    generator = GENERATORS[ptype](params)
    scene, report = generator.build(image_path)
    export_glb(scene, output_path)
    report["output"] = output_path
    report["product_type"] = ptype
    return report


__all__ = [
    "generate_3d_model",
    "export_glb",
    "validate_glb",
    "BaseGenerator",
    "VALID_PRODUCT_TYPES",
    "__version__",
]
