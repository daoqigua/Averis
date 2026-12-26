# Averis 品牌资产：当前来源与打包边界

当前方向为 **Pure White / Agent Blue + 路径汇聚（Convergence）**。这里记录素材来源和真实构建输入，不替代产品设计规范。

## 同源几何与主题

- [mark-v2-convergence.svg](file:///D:/Averis/brand/mark-v2-convergence.svg)、[icon.svg](file:///D:/Averis/brand/icon.svg) 与 [renderer 图标](file:///D:/Averis/ui-next/mark-v2-convergence.svg) 为字节相同的独立 SVG：32 单位画布、两条 2.6 单位曲线、半径 3.1 的中心节点、半径 1.1 的中心孔。全部为本地原创几何，不引用外部图片、脚本或字体。
- PNG、ICO、浅深组合标均使用同一组路径坐标，横纵缩放一致；不另缩窄或上移图形。独立图标采用浅色 tile，使任务栏图标不依赖宿主主题。
- 浅色：白画布 `#FFFFFF`，tile `#EEF4FF`，曲线 `#2856B5` / `#2563EB`，文字 `#202124`。
- 深色：画布 `#0F1115`，tile `#202C3F`，曲线 `#B8D2FF` / `#8AB4F8`，文字 `#F1F3F4`。深色不是浅蓝笔画叠在浅色 tile 上，也不是 Graphite / Indigo 配色。
- [浅色组合标](file:///D:/Averis/brand/lockup-v2-light.svg) / [深色组合标](file:///D:/Averis/brand/lockup-v2-dark.svg) 与 [浅色标题栏 PNG](file:///D:/Averis/brand/titlebar-light.png) / [深色标题栏 PNG](file:///D:/Averis/brand/titlebar-dark.png) 均为 224 × 64。组合标和标题栏 PNG 为透明画布，以免在宿主标题栏产生不一致的底色接缝。master PNG 则为 1024 × 1024 的对应主题展示背景。

## 实际打包输入

[make.js](file:///D:/Averis/make.js#L874-L893) 的 `brandAssets()` 每次构建复制以下 **21 个资产**；它不会从 SVG 自动生成缺失的 PNG：

| 输入 | 内核输出 | 数量 |
| --- | --- | ---: |
| 16 / 32 / 64 / 128 / 256 / 512 / 1024 px PNG | `assets/icons/icon_{size}.png` | 7 |
| [icon.ico](file:///D:/Averis/brand/icon.ico) 与 [icon.svg](file:///D:/Averis/brand/icon.svg) | `assets/icons/` 对应文件 | 2 |
| 16 / 24 / 32 / 48 / 64 / 128 / 256 / 512 / 1024 px PNG | `assets/brand/parse-logo-{size}.png`（历史兼容名称） | 9 |
| [icon.ico](file:///D:/Averis/brand/icon.ico) | `assets/brand/parse-logo.ico` | 1 |
| 浅、深标题栏 PNG | `assets/brand/parse-logo-titlebar-{theme}.png` | 2 |

Windows EXE 的 `rcedit` 同样读取 [icon.ico](file:///D:/Averis/brand/icon.ico)；原生窗口/任务栏图标使用内核 icons 下的 ICO。当前内核源码检索到的标题栏实现是 Electron `titleBarOverlay` 颜色/符号设置，未发现 `parse-logo-titlebar-*` 的显式运行时引用；因此标题栏 PNG 是构建复制的兼容资产，不在此处声称已显示。master、组合标 SVG/HTML 和探索页不在这个复制清单中。更新仓库素材不代表已有安装包已同步；仍需正常构建、检查发布产物。

## 小尺寸事实，不作过度承诺

- [16 px](file:///D:/Averis/brand/icon_16.png)、[24 px](file:///D:/Averis/brand/icon_24.png)、[32 px](file:///D:/Averis/brand/icon_32.png) 均为 RGBA，来自同一 1024 px 图标母版；多尺寸 ICO 含 16、24、32、48、64、128、256 px 帧，前三个帧与对应 PNG 的 RGBA 像素一致。
- 曲线在 16 / 24 / 32 px 下的理论宽度分别约 1.3 / 1.95 / 2.6 px；中心孔直径分别约 1.1 / 1.65 / 2.2 px。因此小尺寸主要依靠交叉路径与中心节点辨识，不承诺 16 px 中心孔可完整分辨，也没有另外声称存在已制作的 16 px 简化版。
- 非抗锯齿边缘的两条笔画相对 tile 对比度：浅色约 6.16:1 / 4.68:1，深色约 9.17:1 / 6.67:1。此为几何色值的对比度，不等于每个抗锯齿像素的对比度，也不能代替 Windows 100% / 150% / 200% 显示缩放下的实际检查。

## 字体与许可边界

- 没有下载、复制或嵌入 TTF、OTF、WOFF / WOFF2 字体。SVG / HTML 使用本地字体回退栈；列出 Noto Sans SC 不代表该字体已经安装或随包提供。
- 标题栏 PNG 的 `Averis` 文字由本机 Windows 的 Segoe UI Bold 栅格化；SVG 组合标使用 `Segoe UI`、700 字重。PNG 中只有渲染后的像素，没有字体程序；SVG 仍是可由宿主字体渲染的文本，不是字体文件或转曲字体。
- 原创几何不是第三方字体/图标包的复制。本仓库尚未为品牌图形单独声明 CC 许可或商标授权；本说明不扩大 [LICENSE](file:///D:/Averis/LICENSE)、[NOTICE](file:///D:/Averis/NOTICE) 与 [LICENSING.md](file:///D:/Averis/LICENSING.md) 规定的范围，不构成商标检索结论。
- 未来如随包分发字体，需单独核实每款字体的分发许可、保留字体名和版权通知，不能以“系统已安装”代替授权。当前仅声明本地回退，不增加第三方字体分发条目。

## 探索页状态

[白色探索页 v3](file:///D:/Averis/brand/visual-exploration-v3-white.html) 是当前方向与真实本地素材预览；其他图形和 Graphite / Indigo 明确标为未采用备选。[Deep Atlantic 探索页 v2](file:///D:/Averis/brand/visual-exploration-v2.html) 仅作历史比较，不作为当前方向。

## 尚需发布验证

本轮已做 SVG/XML、像素尺寸、ICO 帧、颜色和来源检查；尚不能据此宣称已完成 Windows EXE 的图标缓存、Alt-Tab、标题栏实机验证。生成脚本本次保存在会话审计记录，而非仓库中的长期构建工具；后续正式发布流程仍需决定是否将它纳入仓库。
