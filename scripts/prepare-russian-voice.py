"""Prepare the pinned Piper Dmitri Russian voice. Requires ONNX and NumPy."""

import argparse
import hashlib
import json
from pathlib import Path
import runpy

import onnx

MODEL_HASH = "9ed9941bac7373f2ec1be36627e0e71a349a59ca5522d4363fd50701db05193a"
CONFIG_HASH = "c3741c9c1558fc38e902fd80d39155c32a7d019d7d17e3a43eac66b7bd3fbe09"
MAX_ASSET_BYTES = 25 * 1024 * 1024


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Pinned Dmitri ONNX file")
    parser.add_argument("config", type=Path, help="Pinned Dmitri ONNX JSON config")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()

    with args.model.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != MODEL_HASH:
            parser.error("Model checksum differs from the pinned Dmitri export")
    config_bytes = args.config.read_bytes()
    if hashlib.sha256(config_bytes).hexdigest() != CONFIG_HASH:
        parser.error("Config checksum differs from the pinned Piper configuration")

    config = json.loads(config_bytes)
    model = onnx.load(args.model)
    shared_recipe = Path(__file__).with_name("prepare-kazakh-voice.py")
    quantize_weights = runpy.run_path(str(shared_recipe))["quantize_weights"]
    quantize_weights(model)
    model_bytes = model.SerializeToString()
    if len(model_bytes) > MAX_ASSET_BYTES:
        parser.error("Quantized model exceeds the 25 MiB static asset limit")

    args.destination.mkdir(parents=True, exist_ok=True)
    (args.destination / "model-1.bin").write_bytes(model_bytes)
    (args.destination / "piper.json").write_bytes(config_bytes)
    manifest = {"parts": [len(model_bytes)], "sampleRate": config["audio"]["sample_rate"]}
    (args.destination / "model.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")
    print(f"{len(model_bytes):,} bytes in one file")


if __name__ == "__main__":
    main()
