"""Build a folder viewer or a single-file edition using just Python 3.10+."""

from __future__ import annotations
import argparse
import base64
import hashlib
import html
import json
import math
from pathlib import Path, PureWindowsPath
import re
import struct

BASE = Path(__file__).resolve().parent.parent


def require(valid, message):
    if not valid:
        raise ValueError(message)


def local(root, key):
    require(
        isinstance(key, str)
        and key
        and not key.startswith("/")
        and not PureWindowsPath(key).drive
        and "\\" not in key
        and ":" not in key
        and ".." not in key.split("/")
        and not re.search(r"[#?\x00-\x1f]", key),
        "需要包内文件名 " + repr(key),
    )
    p = (root / key).resolve()
    require(root.resolve() in p.parents and p.is_file(), "未找到包内文件 " + key)
    return p


def read(p):
    return p.read_text(encoding="utf-8-sig")


def encode(data):
    return base64.b64encode(data).decode("ascii")


def inspect_glb(data):
    require(
        len(data) >= 28 and struct.unpack_from("<4sII", data) == (b"glTF", 2, len(data)),
        "需要完整的 GLB 2.0 文件",
    )
    count, tag = struct.unpack_from("<I4s", data, 12)
    require(tag == b"JSON" and count % 4 == 0 and count + 28 <= len(data), "GLB 描述区损坏")
    doc = json.loads(data[20 : 20 + count].decode("utf8"))
    size, tag = struct.unpack_from("<I4s", data, 20 + count)
    require(tag == b"BIN\x00" and count + 28 + size == len(data), "GLB 数据区损坏")
    buffers = doc.get("buffers", [])
    require(buffers and buffers[0].get("byteLength", 0) <= size, "GLB 缓冲区长度不符")
    for part in buffers + doc.get("images", []):
        uri = part.get("uri")
        require(
            uri is None
            or (
                isinstance(uri, str)
                and uri.startswith(
                    (
                        "data:image/png;base64,",
                        "data:image/jpeg;base64,",
                        "data:image/webp;base64,",
                        "data:application/octet-stream;base64,",
                    )
                )
            ),
            "GLB 必须内嵌所有纹理与缓冲区",
        )
    require(
        not ({"KHR_texture_basisu"} & set(doc.get("extensionsRequired", []))),
        "请使用内嵌 PNG、JPEG 或 WebP 贴图的 GLB。",
    )
    require(doc.get("scenes") and doc.get("meshes"), "GLB 不含可展示的场景或网格")
    nodes = doc.get("nodes", [])
    triangles = 0
    active = set()

    def add(index):
        nonlocal triangles
        require(
            isinstance(index, int) and 0 <= index < len(nodes) and index not in active,
            "GLB 节点关系错误",
        )
        active.add(index)
        node = nodes[index]
        if "mesh" in node:
            for sub in doc["meshes"][node["mesh"]]["primitives"]:
                pos = sub["attributes"].get("POSITION")
                require(pos is not None, "网格没有坐标")
                n = doc["accessors"][sub.get("indices", pos)]["count"]
                mode = sub.get("mode", 4)
                if mode == 4:
                    require(isinstance(n, int) and n % 3 == 0, "索引数量错误")
                    triangles += n // 3
                elif mode in (5, 6):
                    triangles += max(0, n - 2)
        for child in node.get("children", []):
            add(child)
        active.remove(index)

    for index in doc["scenes"][doc.get("scene", 0)].get("nodes", []):
        add(index)
    require(triangles > 0, "默认场景没有三角面")
    return {
        "triangles": triangles,
        "clips": len(doc.get("animations", [])),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def picture(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raise ValueError("图片须使用 PNG、JPEG 或 WebP")
    return "data:" + mime + ";base64," + encode(data)


def build(root, single=False, *, web=None, studio=False, demo=False):
    root = root.resolve()
    web = web or root / "Web"
    config = json.loads(read(root / "scene.json"))
    title = config.get("title", "三维作品")
    require(isinstance(title, str) and bool(title.strip()), "请填展示标题")
    cards = []
    data = []
    for n, item in enumerate(config["assets"], 1):
        tag = f"{n:02d}"
        name = item["name"]
        require(isinstance(name, str) and name.strip(), "请填写展示名称")
        raw = local(root, item["glb"]).read_bytes()
        info = inspect_glb(raw)
        card = dict(id=tag, name=name, note=str(item.get("note", "")), files=[], **info)
        for field in ["poster", "reference"]:
            if item.get(field):
                card[field] = picture(local(root, item[field]).read_bytes())
        if item.get("panels"):
            require("reference" in card, "使用对照裁切区域时请附完整参考图")
            sheets, panels = [], []
            for panel in item["panels"]:
                file = panel["file"]
                if file != item["reference"] and file not in sheets:
                    sheets.append(file)
                x, y, w, h = panel["box"]
                W, H = panel["size"]
                angle = panel.get("angle", 0)
                require(
                    0 <= x < x + w <= W and 0 <= y < y + h <= H and math.isfinite(angle),
                    "参考图裁切超出范围",
                )
                panels.append(
                    dict(
                        index=sheets.index(file) if file in sheets else -1,
                        name=str(panel.get("name", "对照")),
                        box=[x, y, w, h],
                        size=[W, H],
                        angle=angle,
                        detail=panel.get("detail"),
                    )
                )
            card.update(panels=panels, sheets=[picture(local(root, p).read_bytes()) for p in sheets])
        if "rotation" in item:
            require(
                len(item["rotation"]) == 3 and all(math.isfinite(v) for v in item["rotation"]),
                "旋转参数需要三个角度值",
            )
            card["rotation"] = item["rotation"]
        if "clip" in item:
            require(type(item["clip"]) is int and 0 <= item["clip"] < info["clips"], "动作序号无效")
            card["clip"] = item["clip"]
        if not single:
            for link in item.get("files", []):
                target = local(root, link["file"])
                require(
                    target.suffix.lower() in {".blend", ".png", ".jpg", ".webp", ".jpeg"},
                    "附件须为本地工程或图片",
                )
                card["files"].append(
                    {"name": str(link["name"]), "file": link["file"], "size": target.stat().st_size}
                )
        details = []
        for view in item.get("details", []):
            label = view["name"]
            center = view["center"]
            zoom = view["zoom"]
            angles = view.get("angles", [0, 0])
            require(
                isinstance(label, str)
                and label
                and len(center) == 3
                and len(angles) == 2
                and all(type(x) in (int, float) and math.isfinite(x) for x in [*center, *angles, zoom])
                and all(0 <= x <= 1 for x in center)
                and 1 <= zoom <= 12
                and -89 <= angles[1] <= 89,
                "局部需要名称、三个 0–1 的中心坐标和 1–12 的倍率",
            )
            details.append(dict(name=label, center=center, zoom=zoom, angles=angles))
        card["details"] = details
        data.append(f'<script id="payload-{tag}" type="application/octet-stream">{encode(raw)}</script>')
        cards.append(card)
    require(cards, "请至少提供一个模型")
    packed = json.dumps(
        dict(title=title, assets=cards, studio=studio, demo=demo),
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
    ).replace("<", r"\u003c")
    parts = {
        "TITLE": html.escape(title),
        "EDITOR": "single" if single else "folder",
        "STYLE": read(web / "style.css").replace(
            "@@FONT@@", encode((web / "manrope.woff2").read_bytes())
        ),
        "SCENE": packed,
        "DATA": "\n".join(data),
        "APP": read(web / "viewer.js"),
        "RUNTIME": read(web / "runtime.js"),
    }
    for k in ("APP", "RUNTIME"):
        parts[k] = re.sub("</script", r"<\\/script", parts[k], flags=re.I)
    template = read(web / "page.html")

    def expand(src, values):
        return re.sub(r"@@([A-Z]+)@@", lambda m: values[m[1]], src)

    if studio:
        # Keep a pristine, data-free viewer for export. No sample assets, edit tools or source paths leak.
        plain = {
            **parts,
            "TITLE": "{{TITLE}}",
            "SCENE": "{{SCENE}}",
            "DATA": "{{DATA}}",
            "RUNTIME": "{{LIB}}",
            "EDITOR": "single",
        }
        shell = expand(template, plain)
        segments = re.split(r"(\{\{(?:TITLE|SCENE|DATA|LIB)\}\})", shell)
        serial = json.dumps(segments, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
        template = template.replace(
            '<div class="actions">', '<div class="actions">' + read(web / "toolbar.html")
        )
        template = template.replace("</main>", read(web / "studio.html") + "</main>")
        template = template.replace(
            '<script id="scene"',
            '<script type="application/json" id="layout">' + serial + '</script>\n<script id="scene"',
        )
        template = template.replace(
            '<body data-mode="color">', '<body data-mode="color" class="studio">'
        )
        parts["EDITOR"] = "studio"
        parts["STYLE"] += "\n" + read(web / "studio.css")
        app = read(web / "importers.js") + "\n" + read(web / "studio.js")
        parts["APP"] = parts["APP"].replace(
            "/* EDITOR_ENTRY */", re.sub("</script", r"<\\/script", app, flags=re.I)
        )
    return expand(template, parts)


def save(root, path, single=False):
    require(path.suffix.lower() == ".html", "输出文件名以 .html 结尾")
    require(
        single or path.resolve().parent == root.resolve(),
        "文件夹版放在 scene.json 同目录，独立移交用 --single",
    )
    text = build(root, single=single)
    path.parent.mkdir(exist_ok=True, parents=True)
    with path.open("x", encoding="utf8", newline="\n") as f:
        f.write(text)
    print("WROTE", path, path.stat().st_size)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="从 scene.json 和 Web 模板重建离线展示。")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--single", action="store_true")
    opts = ap.parse_args()
    save(BASE, opts.out or BASE / ("Forma.html" if opts.single else "index-preview.html"), opts.single)
