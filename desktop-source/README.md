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

### 构建和验证候选包

在 `desktop-source/` 下执行。下列步骤使用 Windows x64、Node.js 24 和 Python 3。可用 `AVERIS_TEST_PYTHON` 指定解释器。重编原生模块还需要 Rust 的 MSVC 工具链、Visual Studio C++ 生成工具和 Windows SDK。

```powershell
npm ci --prefix vendor/kernel-src
npm install --prefix vendor --no-save --no-package-lock @electron/asar@3.4.1
node make.js --kernel --build-only --native
node tools/check.js
```

- `--kernel` 从源码重新装配内核和规则库。`--build-only` 只生成 `dist/resources/app.asar` 候选包。省略 `--native` 会沿用仓库随附的预编译模块。完整的本地部署使用 `node make.js`，需要上文的桌面运行环境。
- `vendor/kernel-src/native/` 提供按现有包装层接口编写的 Rust 实现，覆盖机器码、签名验证和数据库字段加解密。历史预编译文件的原始 Rust 工程未公开。`--native` 用锁定依赖构建，在装配前核对临时字段双向读写和测试签名。JavaScript 回退仍保留。
- `node tools/check.js` 自动运行 `tools/*.test.js`，并列出发布环境的 22 组附加测试。当前源码仓库未提供这些 `dist/*.test.js` 文件，仅运行实际存在的测试。原生兼容性用例需要重编产物。未构建时标为跳过，显式指定的 `AVERIS_TEST_NATIVE` 文件不存在时测试失败。界面回归的环境和命令见[体验验收记录](../docs/ux/report.md)。
- 候选包装配和离线测试不包含正式安装、真实模型调用、密钥持久化或联网计费验收。

## 独立许可素材

`rules-library/paper/system/fonts/` 中的 Source Han Serif 字体按 SIL Open Font License 1.1 发布。完整许可保存在 `THIRD-PARTY-LICENSES/Source-Han-Serif-LICENSE.txt`。

`vendor/anime.waapi.min.js` 保留上游 MIT 许可和版权说明。服务提供商图标及品牌标记按各自品牌条款使用。第三方依赖按其 npm 包声明的许可证使用。

完整许可边界见仓库根目录的 `LICENSING.md` 和 `NOTICE`。
