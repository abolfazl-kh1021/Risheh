"""Generator registry — product family → generator class."""

from .decorative_plate import DecorativePlateGenerator
from .flat_artwork import FlatArtworkGenerator
from .framed_artwork import FramedArtworkGenerator
from .imported_mesh import ImportedMeshGenerator
from .pottery import PotteryGenerator
from .textile import TextileGenerator

GENERATORS = {
    "framed": FramedArtworkGenerator,
    "flat": FlatArtworkGenerator,
    "plate": DecorativePlateGenerator,
    "textile": TextileGenerator,
    "pottery": PotteryGenerator,
    "imported": ImportedMeshGenerator,
}

__all__ = ["GENERATORS"] + [c.__name__ for c in GENERATORS.values()]
