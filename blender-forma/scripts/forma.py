"""Build local Forma exhibits. Python 3.10+, Blender for .blend inputs only."""

from __future__ import annotations
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
ASSETS = ROOT / "assets"
EXAMPLE = ROOT / "examples"
TEMPLATE = ASSETS / "viewer"
sys.path.insert(0, str(HERE))
from pack import need, sha, inventory, verify, verify_zip, seal, archive, manifest


def module(path):
    spec = importlib.util.spec_from_file_location("forma_template_" + path.parent.name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def write(p, data):
    with p.open("x", encoding="utf8", newline="\n") as fp:
        fp.write(json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n")


def check():
    need((ROOT / "SKILL.md").is_file() and (ROOT / "agents/openai.yaml").is_file(), "缺少 Forma 入口")
    need(
        (HERE / "export_scene.py").is_file() and (ROOT / "references/workflow.md").is_file(),
        "缺少导出与封装说明",
    )
    need(manifest((EXAMPLE / "SHA256SUMS").read_bytes()) == inventory(EXAMPLE), "示例素材有更改或缺失")
    need((ROOT / "index.html").is_file(), "请先构建工作台")
    need(
        manifest((TEMPLATE / "SHA256SUMS").read_bytes()) == inventory(TEMPLATE),
        "通用展示模板有更改或缺失",
    )
    builder = module(TEMPLATE / "build.py")
    for item in read(EXAMPLE / "gallery.json")["assets"]:
        builder.inspect_glb(builder.local(EXAMPLE, item["source"]).read_bytes())
        for key in ("poster", "reference"):
            if key in item:
                builder.picture(builder.local(EXAMPLE, item[key]).read_bytes())
    print("PASS Forma · offline viewer + editable templates + reusable model gallery")


def safe_target(p):
    if p is None:
        return None
    p = p.resolve()
    need(
        not p.exists()
        and not any(
            p.is_relative_to(d) for d in (HERE, ASSETS, EXAMPLE, ROOT / "agents", ROOT / "references")
        ),
        "请给出不覆盖已有文件的新路径 " + str(p),
    )
    return p


def executable(explicit):
    path = explicit or os.environ.get("BLENDER_BIN") or shutil.which("blender")
    if not path and os.name == "nt":
        from string import ascii_uppercase

        paths = [Path(os.environ["ProgramFiles"])] if os.environ.get("ProgramFiles") else []
        paths += [
            Path(letter + ":/Program Files")
            for letter in ascii_uppercase[2:]
            if Path(letter + ":/Program Files").is_dir()
        ]
        choices = {
            b for p in paths for b in p.glob("Blender Foundation/Blender */blender.exe") if b.is_file()
        }
        path = next(iter(sorted(choices, key=lambda b: b.parent.name, reverse=True)), None)
    if not path and sys.platform == "darwin":
        path = "/Applications/Blender.app/Contents/MacOS/Blender"
    need(path, "请用 --blender 或 BLENDER_BIN 指定 Blender 可执行文件")
    path = Path(shutil.which(str(path)) or path).resolve()
    if path.is_dir():
        path = path / ("blender.exe" if os.name == "nt" else "blender")
    need(path.is_file(), "找不到 Blender 可执行文件")
    return str(path)


def capture(src):
    info = read(src)

    def resolve(item):
        p = module(TEMPLATE / "build.py").local(src.parent, item["file"])
        need(sha(p) == item["sha256"], "capture 校验失败 " + p.name)
        return p

    if "scenes" in info and "name" in info:
        info["models"] = info["scenes"]
        info["asset"] = info["name"]
        info["collection"] = "@asset"
        info["renders"] = {k.replace(".", "-"): v for k, v in info["renders"].items()}
    color = resolve(info["models"]["color"])
    clay = resolve(info["models"]["clay"])
    render = info["renders"].get("color-hero") or info["renders"].get("color-front")
    need(
        color.suffix.lower() == clay.suffix.lower() == ".blend" and render,
        "capture 需要可用的场景与成片",
    )
    return info, color, clay, resolve(render)


def run_export(src, target, opts, job, work):
    export = dict(
        source=str(src),
        out=str(target),
        collection=job.get("collection"),
        sources=opts.sources,
        budget=opts.budget,
    )
    if "frame" in job:
        need(type(job["frame"]) is int, "frame 需要整数")
        export["frame"] = job["frame"]
    config = work / (target.stem + ".json")
    write(config, export)
    args = [
        executable(opts.blender),
        "-b",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "-P",
        str(HERE / "export_scene.py"),
        "--",
        str(config),
    ]
    result = subprocess.run(
        args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf8", errors="replace"
    )
    if result.returncode or not target.is_file():
        raise RuntimeError("Blender 导出失败\n" + result.stdout[-2200:])
    info = read(target.with_suffix(".export.json"))
    print(
        "BLENDER",
        info["blender"],
        info["collection"],
        info["objects"],
        "objects",
        info["triangles"],
        "triangles from",
        info.get("source_triangles"),
    )
    return info


def input_jobs(opts):
    if opts.config:
        need(
            not any([opts.name, opts.collection, opts.reference, opts.poster]),
            "使用 --config 时把名称、集合与图像写入各项",
        )
        setup = read(opts.config)
        title = opts.title or setup.get("title", "三维作品")
        jobs = setup["assets"]
        base = opts.config.resolve().parent
    else:
        base = Path.cwd()
        title = opts.title or "三维作品"
        jobs = [{"source": str(p)} for p in opts.input]
        for field in ("name", "collection", "reference", "poster"):
            values = getattr(opts, field)
            if values:
                need(
                    len(values) == len(jobs),
                    "--" + field + " 请与 --input 按顺序一一对应，复杂组合使用 --config",
                )
                for job, value in zip(jobs, values):
                    job[field] = value
    need(isinstance(jobs, list) and jobs, "请至少提供一个模型")
    for job in jobs:
        need(isinstance(job, dict) and "source" in job, "每项需填写 source")
        need(
            not set(job).difference(
                {
                    "source",
                    "name",
                    "note",
                    "collection",
                    "reference",
                    "poster",
                    "details",
                    "frame",
                    "panels",
                    "rotation",
                    "clip",
                }
            ),
            "模型配置中存在未知字段",
        )
        for key in ("source", "reference", "poster"):
            if job.get(key):
                job[key] = (base / job[key]).resolve(strict=True)
                need(job[key].is_file(), "输入需要为文件")
        for panel in job.get("panels", []):
            panel["file"] = (base / panel["file"]).resolve(strict=True)
            need(panel["file"].is_file(), "找不到局部参考图")
    return title, jobs


def make_scene(opts, root, work):
    title, jobs = input_jobs(opts)
    builder = module(TEMPLATE / "build.py")
    need(manifest((TEMPLATE / "SHA256SUMS").read_bytes()) == inventory(TEMPLATE), "展示模板不完整")
    shutil.copytree(TEMPLATE, root / "Web", ignore=shutil.ignore_patterns("__pycache__", "SHA256SUMS"))
    (root / "models").mkdir()
    scene = dict(title=title, assets=[])
    for n, job in enumerate(jobs, 1):
        ident = f"{n:02d}"
        src = job["source"]
        name = src.stem
        extra = []
        original = sha(src)
        if src.suffix.lower() == ".json":
            cap, src, clay, hero = capture(src)
            name = cap["asset"]
            job.setdefault("collection", cap["collection"])
            job.setdefault("poster", hero)
            extra = [(clay, "白模工程", "clay")]
        glb = work / (ident + ".glb")
        record = {
            "name": job.get("name", name),
            "note": job.get("note", ""),
            "glb": "models/" + ident + ".glb",
            "details": job.get("details", []),
            "files": [],
            "input_sha256": original,
        }
        if src.suffix.lower() == ".blend":
            previous = sha(src)
            export = run_export(src, glb, opts, job, work)
            need(sha(src) == previous, "源文件在导出期间发生变化")
            record["export"] = export
            if opts.sources:
                for fp, caption, look in [
                    (src, "彩模工程" if extra else "Blender 工程", "color"),
                    *extra,
                ]:
                    dest = root / "Blender" / f"{ident}-{look}.blend"
                    dest.parent.mkdir(exist_ok=True)
                    shutil.copyfile(fp, dest)
                    record["files"].append({"name": caption, "file": dest.relative_to(root).as_posix()})
        else:
            need(src.suffix.lower() == ".glb", "输入只支持 .blend、内嵌资源的 .glb 或 capture.json")
            need("collection" not in job and "frame" not in job, "GLB 不支持 Blender 集合筛选或取帧")
            shutil.copyfile(src, glb)
        stats = builder.inspect_glb(glb.read_bytes())
        if "export" in record:
            need(
                stats["triangles"] == record["export"]["triangles"],
                "三角面数有变化，请复查变形、实例和退化面，或给出已确认的 GLB 显示副本",
            )
        shutil.copyfile(glb, root / record["glb"])
        for field in ("reference", "poster"):
            if not job.get(field):
                continue
            fp = job[field]
            ext = fp.suffix.lower()
            need(ext in (".png", ".jpg", ".jpeg", ".webp"), "插图支持 PNG、JPEG 或 WebP")
            record[field] = f"images/{ident}-{field}{ext}"
            dest = root / record[field]
            dest.parent.mkdir(exist_ok=True)
            shutil.copyfile(fp, dest)
        print("DISPLAY", ident, record["name"], stats["triangles"], "triangles", stats["clips"], "clips")
        record["model"] = stats
        panels = []
        by_path = {job["reference"]: record["reference"]} if job.get("reference") else {}
        for sheet in job.get("panels", []):
            photo = sheet["file"]
            if photo not in by_path:
                ext = photo.suffix.lower()
                need(ext in (".png", ".jpg", ".jpeg", ".webp"), "对照图片格式无效")
                relative = f"images/{ident}-ref{len(by_path) + 1}{ext}"
                (root / "images").mkdir(exist_ok=True)
                shutil.copyfile(photo, root / relative)
                by_path[photo] = relative
            panels.append({**sheet, "file": by_path[photo]})
        record["panels"] = panels
        for key in ("rotation", "clip"):
            if key in job:
                record[key] = job[key]
        scene["assets"].append(record)
    write(root / "scene.json", scene)
    builder.save(root, root / "index.html")
    (root / "使用说明.md").write_text(
        "# Forma · 离线展示\n\n请完整解压，打开 [index.html](index.html)。实时三维需支持 WebGL 2 的浏览器。"
        "拖动旋转，滚轮或双指缩放，右键平移，按 R 复位。顶部切换材质，底部切换机位。"
        "「作品资料」里可保存 GLB 展示模型以及随包提供的文件。\n\n"
        "各模型按包围盒最长边归一化同框，不表示实物尺寸比例。白模、淡彩为实时预览。"
        "Blender 取当前帧或指定帧，复杂材质与 Cycles 有差异。已有动画的 GLB 可播放第一段动作。\n\n"
        "修改 [scene.json](scene.json) 的名称、说明、局部或模型路径后，用 Python 3.10 以上版本在本目录运行 "
        "python Web/build.py --out index-preview.html。需要独立文件时运行 python Web/build.py --single --out Forma.html。"
        "独立版保留展示模型与图片，外部 Blender 附件仅随文件夹版提供。修改后原始校验清单不再代表修改版。\n",
        encoding="utf8",
        newline="\n",
    )
    seal(root)


def create(opts):
    folder, single, zipfile_path = (safe_target(p) for p in (opts.out, opts.single, opts.zip))
    need(not opts.studio or single, "--studio 需要指定 --single")
    if single:
        need(single.suffix.lower() == ".html", "单文件用 .html 后缀")
    if zipfile_path:
        need(zipfile_path.suffix.lower() == ".zip", "工程包用 .zip 后缀")
    targets = [p for p in (folder, single, zipfile_path) if p]
    need(targets, "至少指定 --out、--single 或 --zip 中的一项")
    need(
        all(
            a == b or (not a.is_relative_to(b) and not b.is_relative_to(a))
            for a in targets
            for b in targets
        )
        and len(set(targets)) == len(targets),
        "输出路径不能相同或嵌套",
    )
    if getattr(opts, "sources", False):
        need(folder or zipfile_path, "--sources 需要文件夹或压缩包")
    dest = targets[0].parent
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="forma-", dir=dest) as scratch:
        work = Path(scratch)
        root = work / "Forma"
        if opts.action == "demo":
            opts.config = EXAMPLE / "gallery.json"
            opts.name = opts.reference = opts.poster = opts.collection = opts.title = None
            opts.sources = False
        root.mkdir()
        make_scene(opts, root, work)
        build = module(TEMPLATE / "build.py")
        edition, files = verify(root)
        if single:
            text = build.build(
                root, True, studio=opts.studio, demo=opts.action == "demo" and opts.studio
            )
            single.parent.mkdir(parents=True, exist_ok=True)
            with single.open("x", encoding="utf8", newline="\n") as f:
                f.write(text)
            print("SINGLE", single, single.stat().st_size, "bytes")
        if zipfile_path:
            archive(root, zipfile_path)
        if folder:
            folder.parent.mkdir(exist_ok=True, parents=True)
            folder.mkdir()
            for rel in [*files, "SHA256SUMS"]:
                dst = folder / rel
                dst.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(root / rel, dst)
            need(verify(folder) == (edition, files), "复制后的内容与原展示不一致")
            print("OPEN", folder / "index.html")
        print("PASS", edition, len(files), "checked files")


def cli(args):
    p = argparse.ArgumentParser(description="Forma · 生成与验证本地三维展示")
    modes = p.add_subparsers(dest="action", required=True)
    modes.add_parser("check", help="检查本地模板、运行库和模型示例")
    for cmd, desc in (
        ("demo", "取出角色和道具的示例工程"),
        ("build", "从实际模型制作新展示"),
    ):
        q = modes.add_parser(cmd, help=desc)
        q.add_argument("--out", type=Path, help="要新建的离线工程目录")
        q.add_argument("--studio", action="store_true", help="将 --single 做成可继续导入和编辑的工作台")
        q.add_argument("--single", type=Path, help="独立 .html 文件的路径")
        q.add_argument("--zip", type=Path, help="额外打包为 .zip")
        if cmd == "build":
            group = q.add_mutually_exclusive_group(required=True)
            group.add_argument(
                "--input", nargs="+", type=Path, help=".blend、.glb、capture.json，可传多个"
            )
            group.add_argument("--config", type=Path, help="由执行者填写的展示配置")
            q.add_argument("--title")
            q.add_argument("--name", nargs="+")
            q.add_argument("--reference", nargs="+", type=Path)
            q.add_argument("--poster", nargs="+", type=Path)
            q.add_argument("--collection", nargs="+")
            q.add_argument("--sources", action="store_true", help="文件夹版附上自包含的 Blender 工程")
            q.add_argument("--blender", help="指定 Blender 可执行文件")
            q.add_argument(
                "--budget", type=int, default=2600000, help="显示网格的近似三角面目标。0 表示保留原面数"
            )
    q = modes.add_parser("verify", help="核对目录或 zip 的文件、依赖和校验值")
    group = q.add_mutually_exclusive_group(required=True)
    group.add_argument("--folder", type=Path)
    group.add_argument("--zip", type=Path)
    q = modes.add_parser("pack", help="重打包未改动的已校验展示项目")
    q.add_argument("--folder", type=Path, required=True)
    q.add_argument("--zip", type=Path, required=True)
    opts = p.parse_args(args)
    if opts.action == "check":
        check()
    elif opts.action == "verify":
        edition, rows = verify(opts.folder) if opts.folder else verify_zip(opts.zip)
        print("PASS", edition, len(rows), "checked files")
    elif opts.action == "pack":
        archive(opts.folder, safe_target(opts.zip))
    else:
        create(opts)


if __name__ == "__main__":
    embedded = "bpy" in sys.modules and "--" in sys.argv
    try:
        cli(sys.argv[sys.argv.index("--") + 1 :] if embedded else sys.argv[1:])
    except SystemExit as exc:
        if not embedded:
            raise
        if exc.code:
            raise RuntimeError("参数错误") from exc
    except (
        ValueError,
        KeyError,
        OSError,
        RuntimeError,
        TypeError,
        IndexError,
        zipfile.BadZipFile,
    ) as exc:
        if embedded:
            raise
        print("ERROR", exc, file=sys.stderr)
        sys.exit(2)
