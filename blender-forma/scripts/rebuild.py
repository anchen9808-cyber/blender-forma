"""Rebuild the distribution's studio from local HTML, JS, CSS and examples."""

import sys
import argparse
import os
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
from forma import ROOT, TEMPLATE, EXAMPLE, inventory, cli, check


def replace(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(content)
    os.replace(f.name, path)


def stamp(folder):
    body = "".join(h + "  " + k + "\n" for k, h in inventory(folder).items())
    replace(folder / "SHA256SUMS", body.encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description="从源码重建本目录的 Forma 工作台")
    parser.add_argument("--examples", action="store_true", help="重新建立示例素材清单")
    args = parser.parse_args()
    stamp(TEMPLATE)
    if args.examples:
        stamp(EXAMPLE)
    with tempfile.TemporaryDirectory(prefix="forma-studio-") as work:
        tmp = Path(work) / "index.html"
        cli(["demo", "--studio", "--single", str(tmp)])
        data = tmp.read_bytes()
        if b'id="publish"' not in data or b'content="scene-studio"' not in data:
            raise RuntimeError("Studio build is incomplete")
        replace(ROOT / "index.html", data)
    check()
    print("READY", ROOT / "index.html")


if __name__ == "__main__":
    main()
