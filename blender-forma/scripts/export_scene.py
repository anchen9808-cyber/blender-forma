"""Run in a disposable Blender process. Read a scene and export its display geometry."""

from pathlib import Path
import json
import sys
import bpy


def count_tris(ob, deps):
    temp = ob.evaluated_get(deps)
    mesh = temp.to_mesh()
    try:
        return len(mesh.loops) - len(mesh.polygons) * 2 if mesh else 0
    finally:
        temp.to_mesh_clear()


def sample_strips(mesh, ratio):
    """Thin dense repeated curve islands as complete surfaces, retaining their original vertices."""
    import numpy as np

    nv = len(mesh.vertices)
    if nv < 512 or len(mesh.color_attributes):
        return None
    edges = np.empty(len(mesh.edges) * 2, np.int32)
    mesh.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    active = np.zeros(nv, dtype=np.int32)
    np.add.at(active, edges.min(axis=1), 1)
    np.add.at(active, edges.max(axis=1), -1)
    cuts = np.flatnonzero(np.cumsum(active) == 0)
    if len(cuts) < 300:
        return None
    ids = np.searchsorted(cuts, np.arange(nv))
    sizes = np.diff(np.r_[-1, cuts])
    keep = np.random.default_rng(8141 + nv).random(len(cuts)) < max(0.12, ratio)
    keep |= sizes > max(60, np.median(sizes) * 4)
    keep[[0, -1]] = True
    xyz = np.empty(nv * 3, np.float32)
    mesh.vertices.foreach_get("co", xyz)
    xyz = xyz.reshape(-1, 3)
    keep[ids[np.r_[xyz.argmin(axis=0), xyz.argmax(axis=0)]]] = True
    mesh.calc_loop_triangles()
    nt = len(mesh.loop_triangles)
    verts = np.empty(nt * 3, np.int32)
    mats = np.empty(nt, np.int32)
    mesh.loop_triangles.foreach_get("vertices", verts)
    mesh.loop_triangles.foreach_get("material_index", mats)
    verts = verts.reshape(-1, 3)
    comp = ids[verts[:, 0]]
    keep[comp[np.unique(mats, return_index=True)[1]]] = True
    chosen = keep[comp]
    take = keep[ids]
    if take.all() or not np.all(take[verts[chosen]]):
        return None
    remap = np.cumsum(take, dtype=np.int32) - 1
    faces = remap[verts[chosen]]
    new = bpy.data.meshes.new(mesh.name + " display")
    new.vertices.add(int(take.sum()))
    new.vertices.foreach_set("co", xyz[take].ravel())
    new.loops.add(faces.size)
    new.loops.foreach_set("vertex_index", faces.ravel())
    new.polygons.add(len(faces))
    new.polygons.foreach_set("loop_start", np.arange(0, faces.size, 3, dtype=np.int32))
    new.polygons.foreach_set("material_index", mats[chosen])
    new.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
    new.update(calc_edges=True)
    if mesh.uv_layers.active:
        src = mesh.uv_layers.active
        loops = np.empty(nt * 3, np.int32)
        mesh.loop_triangles.foreach_get("loops", loops)
        uvs = np.empty(len(mesh.loops) * 2, np.float32)
        src.data.foreach_get("uv", uvs)
        dest = new.uv_layers.new(name=src.name)
        dest.data.foreach_set("uv", uvs.reshape(-1, 2)[loops.reshape(-1, 3)[chosen]].ravel())
    return new


def display_copy(work, counts, limit, deps):
    """Use an evaluated proxy only when needed. Never save or change the master."""
    from mathutils import Matrix

    total = sum(counts)
    if not limit or total <= limit:
        return work, total, 0
    ratio = min(0.98, max(0.07, limit / total * 0.83))
    proxies = []
    prepared = []
    for ob, n in zip(work, counts):
        ev = ob.evaluated_get(deps)
        new = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=deps)
        if new is None:
            raise ValueError("Unable to evaluate " + ob.name)
        r = max(ratio, min(1, 2800 / max(1, n)))
        reduced = None
        if ob.type == "CURVE" and n > 12000 and len(ob.data.splines) > 300:
            reduced = sample_strips(new, r)
        if reduced is not None:
            bpy.data.meshes.remove(new)
            new = reduced
        mats = [s.material for s in ev.material_slots]
        for idx, mat in enumerate(mats):
            if idx < len(new.materials):
                new.materials[idx] = mat
            else:
                new.materials.append(mat)
        proxy = bpy.data.objects.new(ob.name + " display", new)
        world = ev.matrix_world.copy()
        # Baking the matrix preserves non-uniform parent scales and shear as well.
        new.transform(world)
        if world.to_3x3().determinant() < 0:
            new.flip_normals()
        proxy.matrix_world = Matrix.Identity(4)
        if reduced is None and n > 4500 and r < 0.995:
            dec = proxy.modifiers.new("Display LOD", "DECIMATE")
            dec.ratio = r
            dec.use_collapse_triangulate = True
        prepared.append(proxy)
    bpy.ops.object.select_all(action="DESELECT")
    for proxy in prepared:
        bpy.context.scene.collection.objects.link(proxy)
        proxy.select_set(True)
        proxies.append(proxy)
    bpy.context.view_layer.objects.active = proxies[0]
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    current = [count_tris(o, dg) for o in proxies]
    for ob, n, actual in zip(proxies, counts, current):
        if n and not actual:
            raise ValueError("Display simplification removed geometry " + ob.name)
    print("DISPLAY LOD", total, sum(current), len(proxies), flush=True)
    return proxies, sum(current), sum(x != y for x, y in zip(counts, current))


def presentation_materials(objects):
    """For linked, non-PBR color graphs use the artist's display swatch, a vertex layer or a map."""
    seen = set()
    summary = {"vertex": 0, "image": 0, "swatch": 0}
    for ob in objects:
        for slot in ob.material_slots:
            m = slot.material
            if not m or not m.node_tree or m in seen:
                continue
            seen.add(m)
            tree = m.node_tree
            for p in list(tree.nodes):
                if p.type != "BSDF_PRINCIPLED":
                    continue
                socket = p.inputs.get("Base Color")
                if not socket or not socket.is_linked:
                    continue
                output = socket.links[0].from_socket
                if output.node.type in {"TEX_IMAGE", "VERTEX_COLOR", "RGB", "ATTRIBUTE"}:
                    continue
                queue = [output]
                visited = set()
                points = []
                textures = []
                swatches = []
                while queue and len(visited) < 200:
                    s = queue.pop(0)
                    node = s.node
                    if node in visited:
                        continue
                    visited.add(node)
                    if node.type == "TEX_IMAGE" and node.image and s.name == "Color":
                        if node.image.colorspace_settings.name not in ("Non-Color", "Raw"):
                            textures.append(s)
                    elif node.type in ("VERTEX_COLOR", "ATTRIBUTE") and s.name == "Color":
                        points.append(s)
                    elif node.type == "RGB":
                        swatches.append(list(s.default_value[:3]))
                    elif node.type == "VALTORGB":
                        swatches.append(list(node.color_ramp.evaluate(0.5)[:3]))
                    else:
                        for j in node.inputs:
                            if j.enabled and j.is_linked and j.type in ("RGBA", "VALUE"):
                                queue.append(j.links[0].from_socket)
                if points or textures:
                    tree.links.new((points or textures)[0], socket)
                    summary["vertex" if points else "image"] += 1
                else:
                    col = list(m.diffuse_color[:3])
                    default = list(socket.default_value[:3])
                    if max(abs(x - 0.8) for x in col) < 0.0002:
                        if max(abs(x - 0.8) for x in default) > 0.0002:
                            col = default
                        elif swatches:
                            col = swatches[0]
                    for ln in list(socket.links):
                        tree.links.remove(ln)
                    socket.default_value = (*col, 1.0)
                    summary["swatch"] += 1
    return summary


def clean_vertex_slots(dest):
    """Some exporters emit a white placeholder ahead of the authored point color."""
    import numpy as np, struct

    raw = dest.read_bytes()
    n = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + n])
    changed = 0

    def white(i):
        a = doc["accessors"][i]
        view = doc["bufferViews"][a["bufferView"]]
        if "byteStride" in view or "sparse" in a:
            return False
        kind = {5121: "u1", 5123: "<u2", 5126: "<f4"}.get(a["componentType"])
        if not kind:
            return False
        v = np.frombuffer(
            raw,
            dtype=kind,
            count=a["count"] * (4 if a["type"] == "VEC4" else 3),
            offset=28 + n + view.get("byteOffset", 0) + a.get("byteOffset", 0),
        )
        return np.all(v == (1.0 if kind == "<f4" else np.iinfo(v.dtype).max))

    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            attr = primitive["attributes"]
            if (
                "COLOR_0" in attr
                and "COLOR_1" in attr
                and white(attr["COLOR_0"])
                and not white(attr["COLOR_1"])
            ):
                attr["COLOR_0"], attr["COLOR_1"] = attr["COLOR_1"], attr["COLOR_0"]
                changed += 1
    if changed:
        b = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
        b += b" " * (-len(b) % 4)
        with dest.open("wb") as fh:
            fh.write(struct.pack("<4sIII4s", b"glTF", 2, len(raw) - n + len(b), len(b), b"JSON"))
            fh.write(b)
            fh.write(memoryview(raw)[20 + n :])
    return changed


def main(arg):
    job = json.loads(Path(arg).read_text(encoding="utf-8"))
    src, dest = map(Path, (job["source"], job["out"]))
    if not src.is_file() or dest.exists():
        raise RuntimeError("Need an existing Blender input and new GLB output")
    bpy.ops.wm.open_mainfile(filepath=str(src), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    if "frame" in job:
        scene.frame_set(job["frame"])
    coll = scene.collection
    choices = [c for c in scene.collection.children_recursive if c.asset_data]
    if not job.get("collection") and len(choices) == 1:
        coll = choices[0]
    elif job.get("collection") == "@asset":
        if len(choices) != 1:
            raise ValueError("请指定实际的资产集合")
        coll = choices[0]
    elif job.get("collection"):
        selected = [
            c for c in [coll, *scene.collection.children_recursive] if c.name == job["collection"]
        ]
        if len(selected) != 1:
            raise ValueError("Collection missing or ambiguous: " + job["collection"])
        coll = selected[0]
    externals = []
    for lib in bpy.data.libraries:
        externals.append(lib.name)
    for image in bpy.data.images:
        if (
            image.source in {"FILE", "SEQUENCE", "TILED", "MOVIE"}
            and image.filepath
            and image.users
            and not image.packed_file
        ):
            externals.append(image.name)
    if job.get("sources") and externals:
        raise ValueError(
            "工程引用外部库或未打包图像，请先在副本中本地化并打包，或去掉 --sources。"
            + str(externals[:8])
        )
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    work = []

    def include(c):
        if c.hide_render:
            return
        for ob in c.objects:
            if (
                ob.hide_render
                or ob in work
                or ob.type not in {"MESH", "CURVE", "FONT", "SURFACE", "META"}
            ):
                continue
            if ob.is_missing or ob.data is None or ob.data.is_missing:
                raise ValueError("Missing geometry: " + ob.name)
            if ob.name not in bpy.context.view_layer.objects:
                continue
            work.append(ob)
        for child in c.children:
            include(child)

    include(coll)
    if not work:
        raise ValueError("未找到可导出的几何体。检查集合和视图层，先在副本中将实例变为实际物体。")
    for ob in work:
        ob.hide_select = False
        ob.hide_viewport = False
        ob.hide_set(False)
        ob.select_set(True)
    bpy.context.view_layer.update()
    missing = [o.name for o in work if not o.select_get() or not o.visible_get()]
    if missing:
        raise ValueError("请先在展示副本中启用目标集合的视口可见性。" + str(missing[:5]))
    bpy.context.view_layer.objects.active = work[0]
    deps = bpy.context.evaluated_depsgraph_get()
    counts = [count_tris(o, deps) for o in work]
    full = sum(counts)
    limit = job.get("budget", 2600000)
    if type(limit) is not int or limit < 0:
        raise ValueError("显示预算须为非负整数")
    work, count, optimized = display_copy(work, counts, limit, deps)
    if count == 0:
        raise ValueError("所选几何未包含三角面。")
    corrections = presentation_materials(work)
    supported = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    options = dict(
        filepath=str(dest),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_extras=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
        export_materials="EXPORT",
        use_active_scene=True,
        export_attributes=False,
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=False,
    )
    if "use_selection" not in supported:
        raise RuntimeError("此 Blender 的 glTF 导出器未提供选择导出。")
    status = bpy.ops.export_scene.gltf(**{k: v for k, v in options.items() if k in supported})
    if "FINISHED" not in status or not dest.is_file():
        raise RuntimeError("Failed to export GLB")
    corrections["slots"] = clean_vertex_slots(dest)
    result = dict(
        objects=len(work),
        materials=corrections,
        triangles=count,
        source_triangles=full,
        display_lod=optimized,
        frame=scene.frame_current,
        external_count=len(externals),
        collection=coll.name,
        blender=bpy.app.version_string,
    )
    dest.with_suffix(".export.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf8"
    )
    print("FORMA", result, flush=True)


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1])
