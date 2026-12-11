"""把模型文件按 iGPU Draw 的目录约定摆好。

权重本体留在下载缓存里，模型目录中只放硬链接：既不占两份空间，也不重复下载。
缓存里没有的文件保留已有副本，只把缺的那些列出来，由使用者自己补齐。
"""

import os
import pathlib

ROOT = pathlib.Path(os.environ.get("MODEL_DIR", pathlib.Path(__file__).resolve().parents[2] / "models"))
CACHE = pathlib.Path(os.environ.get("MODEL_CACHE", pathlib.Path.home() / ".cache" / "huggingface" / "hub"))

LAYOUT = {
    "diffusion_models": [
        "anima-turbo-v1.2b.safetensors",
        "flux-2-klein-4b.safetensors",
    ],
    "text_encoders": [
        "qwen_3_06b_base.safetensors",
        "qwen_3_4b.safetensors",
    ],
    "vae": [
        "flux2-vae.safetensors",
        "qwen_image_vae.safetensors",
    ],
    "checkpoints": [],
    "loras": [],
    "upscalers": [],
}

for subdirectory in LAYOUT:
    (ROOT / subdirectory).mkdir(parents=True, exist_ok=True)

index: dict[str, pathlib.Path] = {}
for path in CACHE.rglob("*"):
    if path.is_file():
        index.setdefault(path.name, path)

for subdirectory, filenames in LAYOUT.items():
    for name in filenames:
        destination = ROOT / subdirectory / name
        if destination.exists():
            continue
        source = index.get(name)
        if source is None:
            print(f"缺失 {subdirectory}/{name}", flush=True)
            continue
        os.link(source, destination)
        print(f"链接 {name} -> {subdirectory}", flush=True)

print("当前结构：")
for path in sorted(ROOT.rglob("*")):
    if path.is_file():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size}")
