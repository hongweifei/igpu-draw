#!/usr/bin/env python3
"""OpenVINO GenAI worker for iGPU Draw.

The Node backend owns process lifecycle, cancellation, and the UI. This worker
only exposes a small local HTTP surface for loading an OpenVINO IR model and
running text-to-image, image-to-image, or inpainting generation.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import random
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import openvino as ov
import openvino_genai as ov_genai
from PIL import Image

MODELS_ROOT = ""
DEFAULT_DEVICE = "GPU"
PIPELINE_CACHE: dict[tuple[str, str, str], object] = {}
LOADED_KEY: tuple[str, str, str] | None = None
GENERATION_LOCK = threading.Lock()


def resolve_model(value: str) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise ValueError("缺少 OpenVINO 模型")
    root = os.path.realpath(MODELS_ROOT)
    candidate = value if os.path.isabs(value) else os.path.join(root, value)
    resolved = os.path.realpath(candidate)
    if os.path.commonpath([root, resolved]) != root:
        raise ValueError("OpenVINO 模型必须位于模型根目录内")
    if not os.path.isdir(resolved):
        raise ValueError(f"OpenVINO 模型目录不存在：{resolved}")
    return resolved


def pipeline_class(kind: str):
    if kind == "image":
        return ov_genai.Image2ImagePipeline
    if kind == "inpaint":
        return ov_genai.InpaintingPipeline
    return ov_genai.Text2ImagePipeline


def pipeline_for(model_path: str, kind: str, device: str):
    key = (model_path, kind, device)
    existing = PIPELINE_CACHE.get(key)
    if existing is not None:
        return existing
    pipeline = pipeline_class(kind)(model_path, device)
    PIPELINE_CACHE[key] = pipeline
    return pipeline


def tensor_from_base64(value: str) -> ov.Tensor:
    if not isinstance(value, str) or value == "":
        raise ValueError("缺少图像数据")
    image = Image.open(io.BytesIO(base64.b64decode(value))).convert("RGB")
    return ov.Tensor(np.array(image)[None])


def image_from_array(array: np.ndarray) -> str:
    if array.dtype != np.uint8:
        array = np.clip(array, 0, 255).astype(np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(array).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def images_from_result(result) -> list[str]:
    data = np.asarray(result.data)
    if data.ndim == 4:
        return [image_from_array(item) for item in data]
    return [image_from_array(data)]


def emit(event: dict) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def generate(body: dict) -> dict:
    model = resolve_model(body.get("model"))
    kind = str(body.get("kind") or "text")
    if kind not in {"text", "image", "inpaint"}:
        raise ValueError(f"未知的 OpenVINO 生成类型：{kind}")
    device = str(body.get("device") or DEFAULT_DEVICE)
    prompt = str(body.get("prompt") or "").strip()
    if prompt == "":
        raise ValueError("提示词不能为空")

    steps = int(body.get("steps") or 20)
    width = int(body.get("width") or 512)
    height = int(body.get("height") or 512)
    batch = max(1, min(8, int(body.get("batch") or 1)))
    guidance = float(body.get("guidance") if body.get("guidance") is not None else 7.0)
    seed = int(body.get("seed") if body.get("seed") is not None else -1)
    if seed < 0:
        seed = random.randint(0, 2**31 - 1)

    kwargs = {
        "width": width,
        "height": height,
        "num_images_per_prompt": batch,
        "num_inference_steps": steps,
        "guidance_scale": guidance,
        "rng_seed": seed,
    }
    negative = str(body.get("negative_prompt") or "").strip()
    if negative != "":
        kwargs["negative_prompt"] = negative

    preview = body.get("preview") is True
    stride = max(1, steps // 8)

    def callback(step: int, total_steps: int, latent) -> bool:
        if step % stride == 0 or step + 1 == total_steps:
            emit({"event": "progress", "completed": step + 1, "total": total_steps})
            if preview:
                try:
                    frame = pipeline.decode(latent)
                    emit({"event": "preview", "image": image_from_array(np.asarray(frame.data[0]))})
                except Exception:
                    pass
        return False

    kwargs["callback"] = callback
    pipeline = pipeline_for(model, kind, device)
    if "NPU" in device.upper() and hasattr(pipeline, "reshape"):
        pipeline.reshape(batch, height, width, guidance)
    if kind == "inpaint":
        image = tensor_from_base64(str(body.get("image") or ""))
        mask = tensor_from_base64(str(body.get("mask") or ""))
        result = pipeline.generate(prompt, image=image, mask_image=mask, **kwargs)
    elif kind == "image":
        image = tensor_from_base64(str(body.get("image") or ""))
        strength = float(body.get("strength") if body.get("strength") is not None else 0.65)
        result = pipeline.generate(prompt, image=image, strength=strength, **kwargs)
    else:
        result = pipeline.generate(prompt, **kwargs)

    images = images_from_result(result)
    return {"images": images, "seed": seed, "device": device, "kind": kind}


class Handler(BaseHTTPRequestHandler):
    server_version = "iGPU-Draw-OpenVINO/1.0"

    def log_message(self, format, *args):
        return

    def send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是对象")
        return payload

    def do_GET(self):
        if self.path == "/health":
            try:
                devices = ov.Core().available_devices
            except Exception:
                devices = []
            self.send_json(200, {
                "status": "ok",
                "version": getattr(ov_genai, "__version__", ""),
                "device": DEFAULT_DEVICE,
                "devices": devices,
            })
            return
        self.send_json(404, {"error": "未找到接口"})

    def do_POST(self):
        try:
            if self.path == "/load":
                body = self.read_json()
                model = resolve_model(body.get("model"))
                kind = str(body.get("kind") or "text")
                pipeline_for(model, kind, str(body.get("device") or DEFAULT_DEVICE))
                self.send_json(200, {"status": "loaded", "model": model, "kind": kind})
                return
            if self.path == "/unload":
                PIPELINE_CACHE.clear()
                self.send_json(200, {"status": "unloaded"})
                return
            if self.path == "/generate":
                with GENERATION_LOCK:
                    self.send_json(200, generate(self.read_json()))
                return
            self.send_json(404, {"error": "未找到接口"})
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            self.send_json(500, {"error": str(error)})


def main() -> None:
    global MODELS_ROOT, DEFAULT_DEVICE
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--models-root", required=True)
    parser.add_argument("--device", default="GPU")
    args = parser.parse_args()
    MODELS_ROOT = os.path.realpath(args.models_root)
    DEFAULT_DEVICE = args.device
    os.makedirs(MODELS_ROOT, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(json.dumps({"event": "ready", "port": args.port, "device": DEFAULT_DEVICE}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
