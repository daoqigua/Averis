# Averis

**数学建模与市场调查竞赛工作台。** 从整理赛题和资料，到检查求解过程、分析数据、编辑论文，都可以在项目中完成。

> 本仓库包含 Averis 客户端和项目自有核心源码。第一方核心代码、求解工作流与规则库位于 `desktop-source/`。Windows 便携版通过 Releases 发布。

## 当前工作台

- v5.1 工作台保留原有项目、论文编辑、模型连接、资料库和成果入口。
- 新建项目明确分开数学建模与正大杯 / 市场调查，两套配置和资料审核流程互不混用。
- 数学建模保留赛题模板、组别、论文语言、队伍号、求解模型、输出目录和环境自检设置。
- 保存和运行分开。桌面版创建项目工作区，浏览器保存本地预览草稿。
- `client/ui-next/` 负责工作台、设置、检查器、数据分析与外观，`client/ui/` 保留兼容服务。

[界面审计](docs/ux/audit.md) · [前后截图](docs/ux/compare.html) · [信息架构、设计规范和验收记录](docs/ux/report.md)

## 下载与交流群

- Windows 便携包：[Releases 下载](https://github.com/daoqigua/Averis/releases/latest)
- **没有魔法、网络无法访问 GitHub？加 QQ 群：1104949817** —— 群文件提供软件安装包，进群即可下载，群内交流答疑。

![求解工作台，使用隔离测试项目](docs/ux/after/solve.png)

![论文编辑器，使用测试文档](docs/ux/after/editor.png)

## 它能做什么

- **题目与资料**支持分区选择或拖放文件。桌面版沿用 `题目/` 和 `数据/`，本机显示名、归档和移出不修改磁盘文件。
- **求解工作台**把建模步骤、任务说明、运行信息和日志放在同一页。可切到对话、成果分析或版本记录。
- **成果分析**可从结构化数据画折线图、柱状图和散点图，检查拟合误差，比较两张表的同名列均值。
- **论文工作台**支持章节搜索、公式插入和自动保存。开启底栏开关后，停止输入 3 秒即保存。网页可选择本地 PDF 和同名 `.aux` 或 `.toc` 关联章节，也可手动关联页码。
- **论文图表与引用**在论文工具栏点「图片」「表格」「文献」或「交叉引用」。可以拖入图片、粘贴多行数据、检索文献或定位标签。光标放在已有的标准图表内，再点同名工具即可修改。网页版选择本地图片只预览并写入相对路径。[查看操作演示](https://daoqigua.github.io/Averis/docs/ux/compare.html?v=23#motion)
- **编译与导出**在桌面端按 Ctrl+B 编译。点击问题行，或在编辑区按 F8、Shift+F8 切换位置。网页版可在「编译输出」导入本地 `.log`。桌面端导出 PDF 时可重新编译，Word 导出失败后可直接重试。[查看编译与导出演示](https://github.com/daoqigua/Averis/blob/5dc8a227f8b3f3b465f29a4338e69327991efe15/docs/ux/motion.mp4)

## 快速开始

1. 在 Windows 客户端新建项目，选择建模或调查。填写项目名称就能先保存，之后可在「题目与资料」补充赛题和附件。
2. 在「模型服务」选择端点与模型，填写自己的密钥，测试连接后保存。发送任务会将材料交给你配置的模型服务，关闭联网检索仍会调用模型。
3. 回到「求解工作台」确认任务说明，按需调整项目参数，再点「检查并求解」。在运行日志查看真实事件，在「成果分析」核对输出。
4. 从项目打开「论文编辑」，保存源码，检查编译输出与 PDF 预览，再导出 PDF 或 Word。

浏览器可直接打开 [client/index.html](client/index.html) 保存项目草稿、查看本地数据表、编辑并保存 LaTeX 源码。文件内容仅本次可读，刷新后可重新选择同名文件。浏览器项目保存在当前浏览器中，不会自动导入桌面端。真实求解、编译和论文导出需要完整桌面版。

## 开源范围

`desktop-source/` 中由 Averis 作者创作的核心源码采用 MIT License。该目录包含桌面主进程、求解工作流、规则库、构建脚本和测试。为桌面端复用并带有 `SPDX-License-Identifier: AGPL-3.0-only` 的客户端模块保留 AGPL-3.0-only。

`client/` 和 `desktop-source/` 中带有 `SPDX-License-Identifier: AGPL-3.0-only` 的客户端模块继续采用 AGPL-3.0-only，许可全文在 [client/LICENSE-AGPL-3.0](client/LICENSE-AGPL-3.0)。其他 Averis 第一方源码按根目录 MIT License 发布。第三方软件、字体、服务商图标和品牌素材各自遵循原许可证或品牌条款。

源码文件布局、构建限制与第三方素材说明见 [desktop-source/README.md](desktop-source/README.md)、[desktop-source/THIRD-PARTY-NOTICES.md](desktop-source/THIRD-PARTY-NOTICES.md) 和 [LICENSING.md](LICENSING.md)。

## 数维杯秋季赛信息（2026）

- 竞赛时间：**2026 年 11 月 20 日 09:00 — 11 月 24 日 09:00**（96 小时）
- 报名截止：2026 年 11 月 20 日 06:00
- 论文提交截止：2026 年 11 月 24 日 10:00
- 赛制：全英文论文；MCM / ICM 双赛道；A / B / C / D 任选一题
- 官网：[nmmcm.org.cn](https://www.nmmcm.org.cn/)

以上信息整理自官方公开通知，**以官网最新通知为准**。

## AI 使用与学术诚信

Averis 是辅助工具，不是代写工具：

- 生成内容必须由你独立核验、修改并对结果负责。
- 参加竞赛前，请阅读该赛事的 AI 工具使用规定，按要求声明。
- 不要伪造数据、代码、运行结果或引用。

## 开发

客户端为原生 HTML / CSS / JavaScript。`client/bridge.js` 负责与 Electron 主进程通信。完整桌面端核心源码已放在 `desktop-source/`，其中的 `make.js` 是本地版本使用的装配脚本。

```text
client/
  index.html   界面结构
  styles.css   设计系统
  app.js       交互、演示流程、配置
  bridge.js    Electron / 浏览器桥接
  ui/           兼容层与项目状态模块
  ui-next/      新版工作台、设置与检查器模块
assets/        图标与界面截图
desktop-source/
  make.js      Windows 桌面包装配脚本
  ui/          桌面端兼容工作台
  ui-next/     桌面端新版工作台
  vendor/kernel-src/
               求解服务、IPC、规则库与第一方桌面核心
```

## License

- Averis 第一方桌面核心源码：MIT，见 [desktop-source/LICENSE](desktop-source/LICENSE)
- AGPL 标记客户端模块：AGPL-3.0-only，见 [client/LICENSE-AGPL-3.0](client/LICENSE-AGPL-3.0)
- 其余 Averis 第一方源码：MIT，见 [LICENSE](LICENSE)
- 第三方软件与素材：各自许可证和条款，见 [NOTICE](NOTICE)
