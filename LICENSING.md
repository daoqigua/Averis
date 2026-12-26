# 许可证与开源范围

既有仓库内容保留 AGPL-3.0-only 授权。新公开的 Averis 自有桌面核心源码位于 `desktop-source/`，采用该目录内的 MIT License。

## Averis 核心

`desktop-source/` 中由 Averis 作者创作的核心源码、规则库、项目脚本和已确认归属的资源采用 MIT License，许可全文见 `desktop-source/LICENSE`。核心代码可以使用、复制、修改、合并、发布、分发、再许可和销售，须随副本保留 MIT 版权与许可声明。

## 客户端贡献

原有客户端与文档继续按根目录 `LICENSE` 中的 AGPL-3.0-only 发布。`client/` 中带有 `SPDX-License-Identifier: AGPL-3.0-only` 的文件也由 `client/LICENSE-AGPL-3.0` 提供许可全文。这个改动没有把既有 AGPL 贡献重新许可为 MIT。

## 第三方组件与素材

第三方软件、字体、品牌图标和其他素材按各自许可证或品牌条款使用。依赖版本记录在 `desktop-source/vendor/kernel-src/package-lock.json`。已确认的第三方许可文本和素材说明见 `desktop-source/THIRD-PARTY-NOTICES.md` 与 `desktop-source/THIRD-PARTY-LICENSES/`。

## 本地构建资产

源码仓库不包含 Electron 运行时、`node_modules`、完整 Python / TeX 运行环境或发布目录。Windows 发布包由对应 GitHub Release 提供。当前 native addon 目录只有 Windows 预编译模块和 JavaScript 包装层，Rust 源码未随本仓库提供。包装层含有 JavaScript 回退实现。
