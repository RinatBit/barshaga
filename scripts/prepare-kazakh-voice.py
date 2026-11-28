"""Prepare pinned Kazakh speech models for browser download. Requires ONNX and NumPy."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

SOURCE_HASH = "14702a9ab4aa873164e0d0ac54addc980c575fecd090bb1e1bf8b9b02abfb136"
PIPER_HASH = "4dee767c893e8535da821447d12cb030e3569e11254c14030a1da5d8b2222c16"
PART_BYTES = 16 * 1024 * 1024


def quantize_weights(model):
    graph = model.graph
    initializers = []
    dequantizers = []
    for tensor in graph.initializer:
        if tensor.data_type != TensorProto.FLOAT or len(tensor.dims) < 2 or len(tensor.raw_data) < 16384:
            initializers.append(tensor)
            continue
        weights = numpy_helper.to_array(tensor)
        channel_axes = tuple(range(1, weights.ndim))
        peak = np.abs(weights).max(axis=channel_axes)
        scales = np.maximum(peak / 127, np.finfo(np.float32).tiny)
        broadcast = scales.reshape((-1,) + (1,) * len(channel_axes))
        values = np.rint(weights / broadcast).clip(-127, 127).astype(np.int8)
        int_name = tensor.name + "_int8"
        scale_name = tensor.name + "_scale"
        zero_name = tensor.name + "_zero"
        initializers.extend([
            numpy_helper.from_array(values, int_name),
            numpy_helper.from_array(scales, scale_name),
            numpy_helper.from_array(np.zeros(scales.shape, dtype=np.int8), zero_name),
        ])
        dequantizers.append(helper.make_node(
            "DequantizeLinear", [int_name, scale_name, zero_name], [tensor.name], axis=0
        ))

    # The export adds an untyped diagnostics output that serving never reads.
    nodes = [node for node in graph.node if node.name != "floravox_durations_tap"]
    del graph.output[1:]
    del graph.node[:]
    graph.node.extend(dequantizers + nodes)
    del graph.initializer[:]
    graph.initializer.extend(initializers)
    onnx.checker.check_model(model)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("tokens", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--piper", action="store_true", help="Use the ISSAI Piper ONNX and pass its JSON config in place of tokens")
    args = parser.parse_args()

    expected_hash = PIPER_HASH if args.piper else SOURCE_HASH
    with args.model.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected_hash:
            parser.error("Model checksum differs from the pinned export")
    model = onnx.load(args.model)
    metadata = {entry.key: entry.value for entry in model.metadata_props}
    quantize_weights(model)

    args.destination.mkdir(parents=True, exist_ok=True)
    model_bytes = model.SerializeToString()
    parts = []
    for index, start in enumerate(range(0, len(model_bytes), PART_BYTES), start=1):
        part = model_bytes[start:start + PART_BYTES]
        (args.destination / f"model-{index}.bin").write_bytes(part)
        parts.append(len(part))
    if args.piper:
        config = json.loads(args.tokens.read_text(encoding="utf-8"))
        manifest = {"parts": parts, "sampleRate": config["audio"]["sample_rate"]}
        shutil.copyfile(args.tokens, args.destination / "piper.json")
    else:
        manifest = {
            "parts": parts,
            "sampleRate": int(metadata["sample_rate"]),
            "addBlank": metadata["add_blank"] == "1",
        }
        shutil.copyfile(args.tokens, args.destination / "tokens.txt")
    (args.destination / "model.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")
    print(f"{sum(parts):,} bytes in {len(parts)} files")


if __name__ == "__main__":
    main()
