# 许可证与开源范围

Averis 的第一方源码采用 MIT License，完整文本见根目录 `LICENSE`。

## Averis 核心

`client/`、`desktop-source/` 和其他由 Averis 作者创作的第一方文件均按 MIT License 发布。代码可以使用、复制、修改、合并、发布、分发、再许可和销售，须随副本保留版权与许可声明。第三方软件、字体、品牌图标和其他素材继续按各自许可证或品牌条款使用。

## 第三方组件与素材

第三方软件、字体、品牌图标和其他素材按各自许可证或品牌条款使用。依赖版本记录在 `desktop-source/vendor/kernel-src/package-lock.json`。已确认的第三方许可文本和素材说明见 `desktop-source/THIRD-PARTY-NOTICES.md` 与 `desktop-source/THIRD-PARTY-LICENSES/`。

## 本地构建资产

源码仓库不包含 Electron 运行时、`node_modules`、完整 Python / TeX 运行环境或发布目录。Windows 发布包由对应 GitHub Release 提供。当前 native addon 目录只有 Windows 预编译模块和 JavaScript 包装层，Rust 源码未随本仓库提供。包装层含有 JavaScript 回退实现。
