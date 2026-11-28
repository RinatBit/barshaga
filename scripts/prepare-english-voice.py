"""Prepare the pinned Piper LJ Speech voice. Requires ONNX and NumPy."""

import argparse
import hashlib
import json
from pathlib import Path
import runpy

import onnx

MODEL_HASH = "6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22"
CONFIG_HASH = "141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860"
MAX_ASSET_BYTES = 25 * 1024 * 1024


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Pinned LJ Speech ONNX file")
    parser.add_argument("config", type=Path, help="Pinned LJ Speech JSON configuration")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()

    for file, expected in ((args.model, MODEL_HASH), (args.config, CONFIG_HASH)):
        with file.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                parser.error(f"Checksum differs from the pinned export: {file.name}")

    config = args.config.read_bytes()
    model = onnx.load(args.model)
    recipe = Path(__file__).with_name("prepare-kazakh-voice.py")
    runpy.run_path(str(recipe))["quantize_weights"](model)
    weights = model.SerializeToString()
    if len(weights) > MAX_ASSET_BYTES:
        parser.error("Quantized model exceeds the 25 MiB static asset limit")

    args.destination.mkdir(parents=True, exist_ok=True)
    (args.destination / "model-1.bin").write_bytes(weights)
    (args.destination / "piper.json").write_bytes(config)
    manifest = {"parts": [len(weights)], "sampleRate": json.loads(config)["audio"]["sample_rate"]}
    (args.destination / "model.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")
    print(f"{len(weights):,} bytes")


if __name__ == "__main__":
    main()
