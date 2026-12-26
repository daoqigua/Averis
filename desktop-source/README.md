# 桌面端核心源码

本目录收录 Averis 自有桌面端源码和构建所需的第一方文件。没有其他文件头许可标记的第一方代码按本目录的 MIT License 发布。为桌面端复用且带有 `SPDX-License-Identifier: AGPL-3.0-only` 的客户端模块继续按 AGPL-3.0-only 发布，许可全文在 `../client/LICENSE-AGPL-3.0`。

## 目录内容

- `app.js`、`bridge.js`、`index.html`、`styles.css`、`tokens.css` 和 `chart-library.js` 是桌面端渲染器入口
- `ui/` 与 `ui-next/` 是工作台界面模块
- `vendor/kernel-src/src/`、`extensions/`、`rules-library/` 和 `assets/modeling/` 是求解服务、Agent 调度、内置规则和建模工具源码
- `make.js` 与根目录补丁脚本负责装配桌面端
- `tools/` 保存核心回归检查
- `brand/` 保存 Averis 桌面图标和品牌素材

## 构建边界

`vendor/kernel-src/package-lock.json` 固定核心运行依赖版本。仓库不提交 `node_modules`、Electron 运行时或发布目录。当前 Windows 装配脚本还依赖本地 Electron 文件、`@electron/asar`、rcedit 和 `Averis-app/parse_env` 运行环境。Windows 便携包可从 GitHub Releases 获取。

更新内核和规则库后，在本目录运行 `node make.js --kernel --build-only`，从源码重新生成 `dist/resources/app.asar` 候选包。此命令不写入正在使用的 `Averis-app`。`node make.js` 执行完整本地装配。

内核装配完成后运行 `node tools/check.js`。Word 回归测试需要 Python 3，可用 `AVERIS_TEST_PYTHON` 指定解释器。源码仓库只包含 `tools/` 下的测试，发布环境另有 `dist/*.test.js`。

`vendor/kernel-src/native/` 当前包含 `wrapper.js`、一个短的 `build.rs` 和 Windows 预编译模块。对应的 Rust crate 源码没有出现在现有工作区中，当前源码树无法重新编译该预编译模块。JavaScript 包装层保留了运行时回退实现。

## 独立许可素材

`rules-library/paper/system/fonts/` 中的 Source Han Serif 字体按 SIL Open Font License 1.1 发布。完整许可保存在 `THIRD-PARTY-LICENSES/Source-Han-Serif-LICENSE.txt`。

`vendor/anime.waapi.min.js` 保留上游 MIT 许可和版权说明。服务提供商图标及品牌标记按各自品牌条款使用。第三方依赖按其 npm 包声明的许可证使用。

完整许可边界见仓库根目录的 `LICENSING.md` 和 `NOTICE`。
