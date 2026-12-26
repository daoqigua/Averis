# 数维杯秋季赛 LaTeX 支持文件

本目录来自 2026 第十二届数维杯全国大学生数学建模挑战赛（秋季赛）官方 LaTeX 模板。

- `swmcmthesis.cls`、`swmcmthesis.cfg`：基于官方类文件与配置，装配时复制到工作区论文目录。Parse 主文件控制目录空页眉，并在最后一页输出后回写总页数，无需系统安装 lastpage。
- `cat.pdf`、`gongzhonghao-n.jpg`：官方模板附带图片，仅用于用户核对或示例，不得写入正式论文正文。

Parse 的 `数维杯秋季赛.tex` 使用 `\documentclass{swmcmthesis}`、`\title`、`\abstract`、`\keywords`、`\baominghao`、`\zubie`、`\date`、`\maketitle` 生成官方首页，并在第二页生成目录专用页。
