# Forma · 三维作品展示

**把已经做好的模型放进同一个展台，导出一份能离线打开、旋转和放大查看的 HTML。** 收到展示页的人只需要浏览器。

[下载 Codex Skill · ZIP](https://github.com/anchen9808-cyber/blender-forma/releases/latest/download/blender-forma.zip)　 · 　[下载独立工作台 · HTML](https://github.com/anchen9808-cyber/blender-forma/releases/latest/download/Forma-Studio.html)　 · 　[版本与校验值](https://github.com/anchen9808-cyber/blender-forma/releases/latest)

![Forma 工作台的真实截图。收音机、黄鸟和提包同框，顶部可以导入模型、切换材质或导出展示。](docs/forma-studio.png)

## 1　安装到 Codex

复制下面这段发给能访问本地文件的 Codex。安装后新开一个对话，即可调用 `$blender-forma`。

~~~text
请用 $skill-installer 从 https://github.com/anchen9808-cyber/blender-forma/tree/main/blender-forma 安装 Forma 到我的个人技能目录。保留其他技能。如果已经存在同名技能，请先告诉我。安装后在技能目录运行 python -B scripts/forma.py check，并用 examples/Crystal.glb 在技能目录外生成一份独立展示页，给我打开链接。
~~~

**已经下载 ZIP？** 解压后，在 Codex 中打开包含 `SKILL.md` 的 `blender-forma` 文件夹，发送这句话。

~~~text
请检查当前文件夹中的 blender-forma 技能，将它安装到我的个人 Codex 技能目录，保留已有的其他技能。运行 scripts/forma.py 的 check 检查，完成后用中文告诉我如何开始。
~~~

命令行使用 Python 3.10 或更高版本，无需另装 Python 依赖。读取 .blend 工程需要本机安装 [Blender](https://www.blender.org/download/) 并启用自带的 glTF 导出器。只使用浏览器工作台时，无需安装 Python 和 Codex。

## 2　让 Codex 展示你自己的模型

把模型放在当前项目文件夹，或把文件路径发给 Codex。一个作品可以单独展示，多个作品可以同框。

~~~text
请用 $blender-forma 展示我提供的成品模型。保留源工程，按作品名称整理，多个作品默认同框，允许单独查看。加入我提供的参考图，保留 GLB 中已有的动作。请交付可离线打开的 Forma.html 和可继续编辑的工作台，检查打开、旋转、缩放、材质切换和下载是否正常。不要附带源工程。
~~~

### 接着用 Blender Character Forge 的建模成果

用 [Blender Character Forge](https://github.com/anchen9808-cyber/blender-character-forge) 完成建模后，保留最终交付目录里的记录、彩模、白模和图片。把目录告诉 Codex，再发下面这段。

~~~text
请用 $blender-forma 从我指定的最终交付目录读取 *-result.json 和配套文件，使用彩模做交互展示，附上代表渲染图。白模用页面里的材质切换查看。保留原文件，不重新建模。输出一个能直接发给别人看的 HTML。
~~~

如果只有单独的 `.blend` 文件，可以指定要展示的集合。已有内嵌贴图和动作的 GLB 时，优先提供该文件。

## 3　直接拖入模型，无需安装 Skill

1. 下载 [Forma-Studio.html](https://github.com/anchen9808-cyber/blender-forma/releases/latest/download/Forma-Studio.html)，用支持 WebGL 2 的 Chrome 或 Edge 打开。可以先用 [示例晶簇 GLB](https://raw.githubusercontent.com/anchen9808-cyber/blender-forma/main/blender-forma/examples/Crystal.glb) 试一下。
2. 点击「导入模型」或直接拖入。第一次成功导入会替换示例，再导入会追加到同一展台。
3. 点击「编辑作品」调整名称、顺序、朝向、参考图和动作。单独选择一件作品后，可以把当前角度保存为特写。
4. 点击「导出展示」，选全部或单件，下载 HTML。关闭网页前记得导出。以后把成品网页拖回工作台，就能继续编辑。

| 已有文件 | 怎么打开 |
| --- | --- |
| GLB | 直接拖入。支持内嵌贴图、Draco、Meshopt 和已有动作。 |
| glTF、OBJ、FBX | 连同 BIN、MTL、PNG、JPEG 或 WebP 等配套文件一起选择。复杂材质可能有差异。 |
| STL | 直接查看几何形状。 |
| Blender 工程 | 使用 Skill。Windows 也可解压完整 ZIP，将文件拖到 `导入Blender.cmd` 上。 |
| 建模结果记录 | 将 `capture.json` 或 `*-result.json` 和对应的模型、图片保留在原有相对位置，用 Skill 读取。 |

## 分享前请检查

- **交互**　拖动旋转，右键拖动平移，滚轮或双指缩放。按 R 复位，空格开关环绕。可切换白模、淡彩、彩色和六个预设视角。
- **动作与材质**　网页能播放模型中已有的动画。读取 .blend 时提取静态帧，需要动作请在 Blender 导出动画 GLB。白模和淡彩是实时预览。程序化材质与 Blender 成片可能有差异。
- **模型比例**　同框时按各件作品的最长边对齐大小。尺寸对比请以原工程为准。
- **文件内容**　成品页内含展示网格以及你勾选的图片。隐藏下载按钮不能阻止提取。网页在本机处理文件，请只分享你有权提供的内容。

<details>
<summary>开发者与排查指南</summary>

- [技能入口](blender-forma/SKILL.md) · [命令行、配置和重建说明](blender-forma/references/workflow.md) · [多模型配置示例](blender-forma/examples/gallery.json)
- 将下列命令放在安装后的 `blender-forma` 技能目录中运行，输出到技能目录外尚未使用的文件名。

~~~sh
python -B scripts/forma.py check
python -B scripts/forma.py build --input examples/Crystal.glb --single ../Crystal.html
python -B scripts/forma.py build --config examples/gallery.json --single ../Studio.html --studio
~~~

- Windows 已测试 Chrome、Edge 和 Blender 5.2.5 的导入。其他系统可以下载独立 HTML 或使用 Python 入口，尚未在实体 Mac 和 Linux 桌面验证。
- 离线运行库和字体的许可文本见 [assets/runtime](blender-forma/assets/runtime/)。发布包校验值见 [SHA256SUMS.txt](https://github.com/anchen9808-cyber/blender-forma/releases/latest/download/SHA256SUMS.txt)。

</details>
