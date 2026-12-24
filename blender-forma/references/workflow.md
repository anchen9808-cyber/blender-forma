# 使用现成作品建立 Forma 展台

## 入口

项目的 `index.html` 是独立工作台，双击即可使用。无需安装其他技能。第一次成功导入会清除示例，此后新增作品会加入同一展台。原项目仍可再次打开。导出的是单文件成品，拖回本工作台可以接着修改。编辑暂存在页面中，关闭前请下载，网页不会自动写回用户磁盘。

在 Windows 上双击 `导入Blender.cmd` 选中一个或多个现成文件，也可把文件拖到它上面。脚本使用 Blender 自带的 Python，新建一个带时间戳的工作台 HTML 并打开。通常写在首个文件旁。输入位于项目包内部或目录不可写时会尝试用户文档下的 Forma 文件夹。程序会优先查找 BLENDER_BIN 环境变量、PATH 和常见安装目录。未找到时，根据窗口提示拖入 blender.exe。请在本地解压后运行。

如果用户希望其他人也能用这个展示项目，交付整个干净的项目包。要让其他人欣赏一组具体的新模型，交付导出后的作品页。单文件成品内嵌网格。下载入口开关只影响按钮的显示，不能防止提取。不要附带用户未授权提供的参考资料和源文件。

## 命令行

以下命令在本项目根目录运行。Python 3.10 及以上，无需安装第三方包。涉及 Blender 的输入还需要本机安装 Blender 和自带的 glTF 导出器。用 `--blender` 指明可执行文件，或设置 `BLENDER_BIN`。路径可以带空格。文件写到新路径，已有输出不会被覆盖。

~~~sh
python scripts/forma.py check
python scripts/forma.py build --input "examples/Crystal.glb" --name "晶簇" --single "Crystal.html"
python scripts/forma.py build --input "model-a.glb" "model-b.glb" --title "我的系列" --single "Series.html" --studio
python scripts/forma.py build --input "scene.blend" --collection "Asset" --reference "art.png" --single "Work.html"
python scripts/forma.py build --input "results/capture.json" --out "Show" --single "Show.html" --zip "Show.zip"
python scripts/forma.py verify --folder "Show"
python scripts/forma.py verify --zip "Show.zip"
~~~

- `--single` 内含显示模型、页面脚本、字体、图片和支持的动作。默认是成品。`--studio` 只改变这份单文件，提供可继续添加作品的版本。
- `--out` 生成可修改的模型项目，包含 `index.html`、`scene.json`、`models`、图片、`Web` 模板和校验清单。仅在明确需要且 Blender 工程已经本地化和打包后，才添加 `--sources`。含源文件时请单独交付文件夹或 `--zip`，单个 HTML 不嵌入 .blend。
- `--input` 可混用内嵌贴图的 GLB 2.0、.blend 和建模流程的 `capture.json` 或老版 `*-result.json`。结果记录需和白模、彩模、成片位于原有相对位置，并通过记录中的校验值。自动选取彩色场景、模型集合和代表渲染图。仅有 .blend 时，若场景里恰好有一个标记为资产的集合则优先使用该集合，否则按活动场景的可用几何导出。可通过 `--collection` 限定范围。
- `--name`、`--collection`、`--reference`、`--poster` 都按输入顺序对应。只给部分作品配图时使用配置文件。图片支持 PNG、JPEG、WebP。展示的白模和淡彩是浏览器材质效果，真实 Cycles 成片可作为预览图提供。
- .blend 读取当前帧，可用 `frame` 指定整数帧。显示副本的默认目标约 260 万三角面，高面数时会在临时进程里简化展示网格。需要原面数可设 `--budget 0`，换取更大的网页体积。已有 GLB 直接沿用，不改其几何。复杂节点、粒子、外部库、几何实例和毛发应准备单独的可显示 GLB。自动读取 .blend 的过程不保存源工程。
- `demo --out Example --single Example.html --studio` 构建带示例的工作台。`pack --folder Show --zip Copy.zip` 对未改动的已校验工程重新封装。`verify` 检查文件完整性和本地依赖。运行效果另用浏览器检查。

## 可选配置

`python scripts/forma.py build --config "gallery.json" --single "Exhibit.html"`。路径以配置文件所在目录为准。可运行示例见 [gallery.json](../examples/gallery.json)。

~~~json
{
  "title": "作品集",
  "assets": [
    {
      "source": "A.glb",
      "name": "作品一",
      "note": "作者或说明",
      "reference": "A-sheet.png",
      "poster": "A-preview.png",
      "rotation": [0, 0, 0],
      "details": [
        {"name": "顶部", "center": [0.5, 0.80, 0.5], "zoom": 2.3, "angles": [20, 12]}
      ],
      "panels": [
        {"file":"A-sheet.png", "name":"正面", "size":[1800,900], "box":[0,0,600,900], "angle":0},
        {"file":"A-sheet.png", "name":"侧面", "size":[1800,900], "box":[600,0,600,900], "angle":90},
        {"file":"A-sheet.png", "name":"背面", "size":[1800,900], "box":[1200,0,600,900], "angle":180}
      ]
    },
    {"source": "B.blend", "name": "作品二", "collection": "Product", "frame": 1}
  ]
}
~~~

- `center` 是当前朝向下包围盒中的位置，依次为横向左到右、纵向底到顶、深度背到前，各值为 0 至 1。`zoom` 范围 1 至 12。`angles` 是水平角和仰角，正面为 0，右侧为 90，俯视为正仰角。`rotation` 按 X、Y、Z 传角度。带动画的 GLB 可用 `clip` 选择从 0 开始的动作序号。
- `panels` 可让对照窗跟随模型角度。`size` 是原图像素宽高，`box` 是从原图左上角起的横坐标、纵坐标、宽和高。可用 `"detail":"d0"` 指定首个特写的对照区域。只配一张完整参考图时省略 `panels`。
- 切换单件、同框和六个视角，核对比例、中心、纹理方向及操作区域。模型按各自包围盒最长边归一化，同框不能作为实物比例尺。只有经过授权的素材才随包移动。无需上传网页或启动服务器。

## 开发维护

HTML、CSS、加载器、交互和页面构建器位于 `assets/viewer`。离线库为 `runtime.js`，通常可直接复用。前端源文件更新后，运行 `python scripts/rebuild.py` 在本项目中更新模板清单和工作台。更新了示例时可加 `--examples`。该命令只用于维护工作台代码，重新生成的文件会覆盖本项目入口。

需要重建 JavaScript 依赖时，`assets/runtime/bundle.cjs` 使用 three 0.180.0、meshoptimizer 0.24.0 和 esbuild 0.25.12。安装到单独的开发副本，在项目根目录运行 `node assets/runtime/bundle.cjs assets/viewer/runtime.js`，再运行上述重建脚本。相关许可证随运行库附带，源文本放在 `assets/runtime`。