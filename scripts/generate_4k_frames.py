from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
FRAME_COUNT = 192


def generate_frame(index: int) -> int:
    source = ROOT / "frames" / f"ezgif-frame-{index:03}.jpg"
    with Image.open(source) as original:
        image = original.convert("RGB")
        for directory, size in (
            ("frames-1080p", (1920, 1080)),
            ("frames-4k", (3840, 2160)),
        ):
            destination = ROOT / directory / f"frame-{index:03}.webp"
            if destination.exists():
                continue
            enlarged = image.resize(size, Image.Resampling.LANCZOS)
            sharpened = enlarged.filter(
                ImageFilter.UnsharpMask(radius=1.4 if size[0] == 3840 else 1.0,
                                        percent=45, threshold=3)
            )
            sharpened.save(destination, "WEBP", quality=82, method=4)
    return index


if __name__ == "__main__":
    for directory in ("frames-1080p", "frames-4k"):
        (ROOT / directory).mkdir(exist_ok=True)
    with ProcessPoolExecutor(max_workers=3) as pool:
        for completed, _ in enumerate(pool.map(generate_frame, range(1, FRAME_COUNT + 1)), 1):
            if completed % 24 == 0:
                print(f"Generated {completed}/{FRAME_COUNT}", flush=True)
