# Averis

**数学建模与市场调查竞赛工作台。** 在一个项目里整理赛题和数据、跟踪求解进度、核对结果，再用 LaTeX 撰写论文。

[下载 Windows 便携版](https://github.com/daoqigua/Averis/releases/latest) · [打开网页预览](https://daoqigua.github.io/Averis/client/) · [桌面端源码与构建说明](desktop-source/README.md)

![晴空澄蓝工作台的开始页，选择数学建模或市场调查](docs/ux/sky/after-start.png)

> 本页说明 r25 分支中的晴空澄蓝工作台。下载页和网页预览各自独立发布，功能可能与本分支不同。

## 选择使用方式

| 你想做的事 | 网页预览 | Windows 桌面版 |
| --- | --- | --- |
| 新建项目 | 保存在当前浏览器 | 创建本地项目目录 |
| 查看题目和数据 | 本次会话可读，刷新后需重选文件 | 从项目目录读取 |
| 撰写论文 | 编辑源码，关联本地 PDF，导入编译日志 | 编辑源码，编译 PDF，导出 Word |
| 运行求解 | 仅保存草稿 | 配置模型后可发起任务 |

浏览器项目不会自动同步到桌面版。网页预览无需填写 API Key。无法访问 GitHub 时，可在 QQ 群 **1104949817** 获取安装包和交流使用问题。

## 从新建项目到交付论文

1. **选类型。** 点击侧栏「新建项目」，即使已有项目，也会打开独立开始页。选择「数学建模」或「市场调查」后进入[项目表单](docs/ux/sky/project-form.png)。表单顶部可以切换类型，取消会回到开始页。
2. **保存项目。** 只填项目名称就可以保存，保存不会启动求解。稍后在「题目与资料」补充题目和附件。数学建模可指定项目目录、模板、组别、语言和队伍号。项目参数优先于全局默认值。市场调查按选题、设计、回收、分析、报告和交付六阶段确认材料，空文件不能用于确认。
3. **配置模型。** 在桌面端「模型服务」核对服务商、API 地址和模型 ID，测试通过后保存。更换服务商、协议、主机或端口时，输入框会清空并恢复遮蔽。请填写新端点的密钥并重新测试。
4. **运行并核对。** 在「求解工作台」确认任务说明，点击「检查并求解」。预检和启动使用项目选定的模型，未指定时使用已保存的默认模型。提交后，配置的模型服务会收到任务材料。关闭联网检索仍会调用模型。关闭环境自检只跳过可选的环境探测，仍会核对连接与资料。离开检查页后可从标题栏查看结果，重新检查才会启动。
5. **撰写与导出。** 在「论文编辑」中打开含 `\documentclass` 的主稿。桌面端按 `Ctrl+B` 编译，按 `F8` 定位下一处错误。Word 导出使用当前打开的主稿，支持自定义文件名。导出后请核对标题和图表顺序。

![求解工作台的建模步骤、任务说明和运行日志，使用隔离测试项目](docs/ux/sky/after-workspace.png)

### 选择和更换论文模板

新建数学建模项目时，「自动识别」会从项目名、题目说明和附件名中匹配亚太赛或数维杯，未匹配时使用高教社杯。若已确定比赛，建议直接选模板。亚太赛包含七个英文章节文件、模板类和控制页。

桌面端已有项目请先保存并关闭论文，再到「项目参数」选择目标模板并确认。原稿保存在 `资料备份/切换模板-*/`，题目、数据和求解文件留在原处。新稿使用新模板，需自行合并旧稿内容。「输出目录」只在新建时选择，开启自动打开后，求解完成会打开当前项目文件夹。

## 它能做什么

- **题目与资料**支持分区添加和拖放。修改显示名、归档和移出只影响列表。桌面端另有「磁盘改名」和「移入回收站」。改名会更新可识别的文本相对路径，动态拼接的路径请手动核对。可撤销上次操作或从项目回收站恢复文件。
- **求解工作台**显示建模步骤、日志和整机 CPU、内存使用情况。数学项目只读讨论结束后可继续求解。在「运行历史」中任选两轮，按文件与工作表查看变动和数值列均值差异。文件详情会显示可追溯的运行编号。
- **成果分析**支持 CSV、TSV、嵌套 JSON 对象和桌面端 Excel 工作表。可画折线图、柱状图和散点图，检查拟合误差。对照时可换算同名列的兼容单位，如 `质量 (g)` 与 `质量 (kg)`。大型表格会标明预览行数，均值按完整解析的数据计算。
- **完整备份与恢复**可将项目文件、对话和运行记录导出为 ZIP。请妥善保管原始资料，只恢复可信备份。在项目列表点「恢复备份」并选择 ZIP。桌面端会校验文件并在当前工作区另建项目，原项目保持不变。模型服务密钥、回收站和撤销记录不随备份迁移。
- **论文工作台**支持章节搜索、公式插入和自动保存。开启底栏开关后，停止输入 3 秒即保存。网页可选择本地 PDF 和同名 `.aux` 或 `.toc` 关联章节，也可手动关联页码。
- **论文图表与引用**在论文工具栏点「图片」「表格」「文献」或「交叉引用」。可以拖入图片、粘贴多行数据、检索文献或定位标签。光标放在已有的标准图表内，再点同名工具即可修改。网页版选择本地图片只预览并写入相对路径。[查看操作演示](https://daoqigua.github.io/Averis/docs/ux/compare.html?v=23#motion)
- **编译与导出**在桌面端按 Ctrl+B 编译。点击问题行，或在编辑区按 F8、Shift+F8 切换位置。网页版可在「编译输出」导入本地 `.log`。桌面端导出 PDF 时可重新编译。Word 按主稿中的 `\input` 和 `\include` 合并章节，忽略注释。缺章时先补齐提示的文件，再重试导出。[查看编译与导出演示](https://github.com/daoqigua/Averis/blob/5dc8a227f8b3f3b465f29a4338e69327991efe15/docs/ux/motion.mp4)

![论文编辑器中的章节大纲、LaTeX 源码和 PDF 预览区](docs/ux/sky/after-writing.png)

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

两端沿用 r25 的晴空澄蓝界面。网页预览直接打开 [client/index.html](client/index.html)。Windows 打包时，[make.js](desktop-source/make.js) 从 `desktop-source/` 复制渲染器和界面模块。修改两端共用的界面时，请分别核对这两个目录。

```text
client/
  index.html   界面结构
  styles.css   设计系统
  app.js       交互、演示流程、配置
  bridge.js    浏览器与桌面接口适配
  ui/           兼容层与项目状态模块
  ui-next/      新版工作台、设置与检查器模块
assets/        图标与界面截图
desktop-source/
  make.js      Windows 桌面包装配脚本
  app.js       桌面端论文编辑、编译与导出交互
  tools/       桌面端回归测试
  ui/          桌面端兼容工作台
  ui-next/     桌面端新版工作台
  vendor/kernel-src/
               求解服务、IPC、规则库与第一方桌面核心
```

在仓库根目录用 Node.js 运行开始页、新建表单和工作台回归测试。

```sh
node --test desktop-source/tools/workbench-project-type-illustrations.test.js desktop-source/tools/workbench-welcome-style.test.js desktop-source/tools/workbench-welcome.test.js desktop-source/tools/workbench-ui-v51.test.js
```

上述用例使用模拟接口。浏览器与 Electron 的界面走查见 [回归脚本](tests/workbench.cjs)，依赖和历史验收范围见 [r25 验收记录](docs/ux/report.md)。另可查看[改版前审计](docs/ux/audit.md)和[界面对比](docs/ux/compare.html)。

## License

- Averis 第一方桌面核心源码：MIT，见 [desktop-source/LICENSE](desktop-source/LICENSE)
- AGPL 标记客户端模块：AGPL-3.0-only，见 [client/LICENSE-AGPL-3.0](client/LICENSE-AGPL-3.0)
- 其余 Averis 第一方源码：MIT，见 [LICENSE](LICENSE)
- 第三方软件与素材：各自许可证和条款，见 [NOTICE](NOTICE)
