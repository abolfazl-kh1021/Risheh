"""Generator base class.

Every product family owns a generator with the same contract:

    generator = FramedArtworkGenerator(params)
    scene, report = generator.build(image_path)

`scene` is a trimesh.Scene whose nodes are NAMED after their real role
("Backing Board", "Frame", …) so the GLB stays inspectable in Blender.
`report` is a plain dict — it is stored in the admin panel as metadata
and shown next to the validation report.

Units: parameters arrive in CENTIMETRES; geometry is built in METRES
(cm / 100) so model-viewer and Blender treat the export as real scale.
"""

from __future__ import annotations

from ..textures.processor import TextureError, load_texture


class BaseGenerator:
    """Shared plumbing: parameter access + texture loading."""

    #: geometry built in metres (converted from cm)
    SCALE = 0.01

    def __init__(self, params):
        self.params = dict(params or {})

    def p(self, key, default, cast=float, minimum=None, maximum=None):
        """Read a parameter with clamping (bad values fall back safely)."""
        try:
            v = cast(self.params.get(key, default))
        except (TypeError, ValueError):
            v = cast(default)
        if minimum is not None:
            v = max(minimum, v)
        if maximum is not None:
            v = min(maximum, v)
        return v

    def flag(self, key, default=False):
        v = self.params.get(key, default)
        if isinstance(v, bool):
            return v
        return str(v).lower() in {"1", "true", "yes", "on"}

    def load_image(self, image_path, max_res=None):
        if max_res is None:
            max_res = int(self.p("texture_res", 1024, cast=float, minimum=128, maximum=4096))
        try:
            return load_texture(image_path, max_res=max_res)
        except TextureError:
            # The admin asked for a model without/with a broken photo:
            # keep going with neutral materials instead of failing silently.
            return None

    # subclasses implement ----------------------------------------------
    def build(self, image_path):
        raise NotImplementedError
