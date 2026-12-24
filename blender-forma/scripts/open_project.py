"""Open finished models in the portable Forma studio. Runs in Blender's bundled Python."""

from pathlib import Path
import sys
import os
import datetime
import argparse

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from forma import cli, ROOT


def pick_windows():
    import ctypes as ct
    from ctypes import wintypes as w

    class FILES(ct.Structure):
        _fields_ = [
            ("lStructSize", w.DWORD),
            ("hwndOwner", w.HWND),
            ("hInstance", w.HINSTANCE),
            ("lpstrFilter", w.LPCWSTR),
            ("lpstrCustomFilter", w.LPWSTR),
            ("nMaxCustFilter", w.DWORD),
            ("nFilterIndex", w.DWORD),
            ("lpstrFile", w.LPWSTR),
            ("nMaxFile", w.DWORD),
            ("lpstrFileTitle", w.LPWSTR),
            ("nMaxFileTitle", w.DWORD),
            ("lpstrInitialDir", w.LPCWSTR),
            ("lpstrTitle", w.LPCWSTR),
            ("Flags", w.DWORD),
            ("nFileOffset", w.WORD),
            ("nFileExtension", w.WORD),
            ("lpstrDefExt", w.LPCWSTR),
            ("lCustData", w.LPARAM),
            ("lpfnHook", ct.c_void_p),
            ("lpTemplateName", w.LPCWSTR),
            ("pvReserved", ct.c_void_p),
            ("dwReserved", w.DWORD),
            ("FlagsEx", w.DWORD),
        ]

    buf = ct.create_unicode_buffer(65536)
    opt = FILES()
    opt.lStructSize = ct.sizeof(FILES)
    opt.lpstrFile = ct.cast(buf, w.LPWSTR)
    opt.nMaxFile = len(buf)
    opt.lpstrTitle = "选择一个或多个已完成的作品"
    opt.lpstrFilter = (
        "Blender、GLB 或建模结果记录\0*.blend;*.glb;capture.json;*-result.json\0所有文件\0*.*\0\0"
    )
    opt.Flags = 0x80000 | 0x1000 | 0x800 | 0x200 | 0x8 | 0x4
    if not ct.windll.comdlg32.GetOpenFileNameW(ct.byref(opt)):
        code = ct.windll.comdlg32.CommDlgExtendedError()
        if code:
            raise OSError("无法打开选择窗口 " + str(code))
        return []
    tokens = buf[:].split("\0\0", 1)[0].split("\0")
    if len(tokens) == 1:
        return [Path(tokens[0])]
    return [Path(tokens[0]) / part for part in tokens[1:]]


def main():
    using_blender = "bpy" in sys.modules and "--" in sys.argv
    parser = argparse.ArgumentParser(description="用已有 Blender 模型新建 Forma 工作台")
    parser.add_argument("paths", nargs="*", type=Path)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--blender", type=Path)
    parser.add_argument("--budget", type=int, default=2600000)
    opts = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if using_blender else sys.argv[1:])
    if using_blender:
        import bpy

        opts.blender = bpy.app.binary_path
    files = opts.paths
    if not files and os.name == "nt":
        files = pick_windows()
    if not files:
        return
    files = [p.resolve(strict=True) for p in files]
    title = files[0].stem if len(files) == 1 and files[0].suffix.lower() != ".json" else "我的作品"
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    base = files[0].parent
    if base.is_relative_to(ROOT) or not os.access(base, os.W_OK):
        base = Path.home() / "Documents" / "Forma"
    page = opts.output or base / ("Forma-" + stamp + ".html")
    print("Opening", len(files), "model(s) in Forma...", flush=True)
    args = [
        "build",
        "--input",
        *map(str, files),
        "--studio",
        "--single",
        str(page),
        "--title",
        title,
        "--budget",
        str(opts.budget),
    ]
    if opts.blender:
        args += ["--blender", str(opts.blender)]
    cli(args)
    if not opts.no_open:
        if os.name == "nt":
            os.startfile(str(page.resolve()))
        else:
            import webbrowser

            webbrowser.open(page.resolve().as_uri())
    print("FORMA STUDIO", page.resolve(), flush=True)


if __name__ == "__main__":
    main()
