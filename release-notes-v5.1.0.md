# Averis 5.1.0

## Windows 便携版

下载 `Averis-Windows-x64-v5.1.0.zip`，解压后运行 `Averis.exe`。SHA-256 校验值在同名 `.sha256` 文件中。

## 更新内容

- 侧栏“新建项目”会始终打开独立的开始页，即使工作区已有项目也会显示数学建模和市场调查入口。
- 类型卡片进入原有项目填写流程，取消时返回开始页。
- Averis 自有桌面核心源码与规则库已公开在 `desktop-source/`，按 MIT License 发布。
- 既有 AGPL-3.0-only 客户端贡献保留原许可，第三方依赖、字体和品牌素材保留各自条款。

## 源码与构建说明

源码位于仓库的 `desktop-source/`。装配脚本需要本地 Electron、`@electron/asar`、rcedit 和 Python / TeX 运行环境。当前 native addon 目录没有随包提供对应 Rust crate 源码，JavaScript 包装层包含回退实现。
