"""Seal a self-contained Forma folder. Verify bytes and links again after extraction."""

from __future__ import annotations
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path, PureWindowsPath
import re
from urllib.parse import unquote, urlsplit
import zipfile


def need(test, message):
    if not test:
        raise ValueError(message)


def digest(stream):
    h = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(block)
    return h.hexdigest()


def sha(path):
    with path.open("rb") as fp:
        return digest(fp)


def path_ok(name):
    return (
        isinstance(name, str)
        and bool(name)
        and "\\" not in name
        and ":" not in name
        and not PureWindowsPath(name).drive
        and not name.startswith("/")
        and not re.search(r"[\x00-\x1f]", name)
        and all(k not in {"", ".", ".."} and not k.endswith((".", " ")) for k in name.split("/"))
    )


def inventory(root):
    root = root.resolve()
    records = {}
    for fp in sorted(root.rglob("*")):
        rel = fp.relative_to(root).as_posix()
        need(not fp.is_symlink() and fp.resolve() == fp, "不打包软链接或重定向文件 " + rel)
        if (
            fp.is_dir()
            or "__pycache__" in fp.parts
            or fp.name in (".DS_Store", "Thumbs.db")
            or rel == "SHA256SUMS"
        ):
            continue
        need(fp.is_file() and path_ok(rel), "不支持的文件名 " + rel)
        records[rel] = sha(fp)
    need(len(records) == len(set(k.casefold() for k in records)), "文件路径大小写冲突")
    return records


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.edition = None

    def handle_starttag(self, tag, attributes):
        attr = dict(attributes)
        if tag == "meta" and attr.get("name") == "forma-edition":
            self.edition = attr.get("content")
        for key in ("href", "src", "poster", "action"):
            value = attr.get(key)
            if not value or value.startswith(("#", "data:")):
                continue
            url = urlsplit(value)
            need(not url.scheme and not url.netloc and not url.query, "视图含外部链接 " + value[:100])
            path = unquote(url.path).removeprefix("./")
            need(path_ok(path), "链接越出项目 " + value[:100])
            self.links.append(path)


def manifest(raw):
    result = {}
    for line in raw.decode("utf8").splitlines():
        h, rel = line.split("  ", 1)
        need(path_ok(rel) and rel not in result and re.fullmatch("[a-f0-9]{64}", h), "校验清单损坏")
        result[rel] = h
    return result


def inspect(records, get):
    need("index.html" in records, "少了 index.html")
    page = get("index.html").decode("utf8")
    info = Links()
    info.feed(page[: page.index("<script")])
    edition = info.edition
    need(edition == "scene-folder", "需要 Forma 工程文件夹")
    required = set(info.links)
    required.update(("Web/build.py", "Web/runtime.js"))
    required.update(
        ("Web/style.css", "Web/manrope.woff2", "Web/page.html", "Web/viewer.js", "scene.json")
    )
    need("scene.json" in records, "缺少 scene.json")
    config = json.loads(get("scene.json"))
    need(config.get("assets"), "展示列表为空")
    for i, item in enumerate(config["assets"], 1):
        required.add(item["glb"])
        for key in ("reference", "poster"):
            if item.get(key):
                required.add(item[key])
        for panel in item.get("panels", []):
            required.add(panel["file"])
        for link in item.get("files", []):
            required.add(link["file"])
        need(f'id="payload-{i:02}"' in page, "页面缺少展示模型 " + str(i))
    missing = required.difference(records)
    need(not missing, "页面依赖缺失 " + repr(sorted(missing)))
    if "使用说明.md" in records:
        for link in re.findall(r"\]\(([^)\s#]+)(?:#[^)]*)?\)", get("使用说明.md").decode("utf8")):
            need(link.removeprefix("./") in records, "使用说明含失效链接 " + link)
    return edition


def seal(root):
    root = root.resolve()
    items = inventory(root)
    inspect(items, lambda name: (root / name).read_bytes())
    with (root / "SHA256SUMS").open("x", encoding="utf8", newline="\n") as fp:
        for name, h in items.items():
            fp.write(f"{h}  {name}\n")
    return items


def verify(root):
    root = root.resolve()
    listed = manifest((root / "SHA256SUMS").read_bytes())
    actual = inventory(root)
    errors = [k for k in (listed.keys() | actual.keys()) if listed.get(k) != actual.get(k)]
    need(not errors, "文件缺失、增加或已更改 " + str(sorted(errors)[:8]))
    return inspect(listed, lambda name: (root / name).read_bytes()), listed


def verify_zip(path):
    with zipfile.ZipFile(path) as z:
        keys = z.namelist()
        need(
            "SHA256SUMS" in keys and len({k.casefold() for k in keys}) == len(keys),
            "压缩包缺校验清单或有重复项",
        )
        need(all(path_ok(k) for k in keys), "压缩包路径无效")
        listed = manifest(z.read("SHA256SUMS"))
        need(set(keys) == set(listed) | {"SHA256SUMS"}, "压缩包文件表不完整")
        for k, h in listed.items():
            with z.open(k) as fp:
                need(digest(fp) == h, "压缩文件校验失败 " + k)
        return inspect(listed, z.read), listed


def archive(root, target):
    root = root.resolve()
    target = target.resolve()
    need(
        not target.exists() and not target.is_relative_to(root) and target.suffix.lower() == ".zip",
        "请给包外未占用的 ZIP 路径",
    )
    edition, items = verify(root)
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        output = target.open("xb")
    except FileExistsError:
        raise ValueError("已有同名压缩包")
    try:
        with (
            output,
            zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z,
        ):
            for k in ["index.html", *sorted(set(items) - {"index.html"}), "SHA256SUMS"]:
                raw = Path(k).suffix.lower() in (
                    ".png",
                    ".jpg",
                    ".webp",
                    ".mp4",
                    ".zip",
                    ".gz",
                    ".woff2",
                    ".blend",
                )
                z.write(root / k, k, compress_type=zipfile.ZIP_STORED if raw else zipfile.ZIP_DEFLATED)
        need(verify_zip(target) == (edition, items), "解包后内容有变化")
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    print("ZIP", target, target.stat().st_size, "bytes", len(items) + 1, "entries")
