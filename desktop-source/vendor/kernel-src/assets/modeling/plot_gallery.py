#!/usr/bin/env python3
"""Deterministic advanced academic plotting gallery used by Parse V3 QA."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.font_manager as font_manager
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.patches import FancyArrowPatch, Polygon, Rectangle
import networkx as nx
import numpy as np
from PIL import Image


PALETTE = ["#2166AC", "#67A9CF", "#D1E5F0", "#F4A582", "#B2182B", "#2B8CBE", "#7BCCC4", "#F6BD60"]
for font_path in [Path("C:/Windows/Fonts/simsun.ttc"), Path("C:/Windows/Fonts/msyh.ttc")]:
    if font_path.exists():
        font_manager.fontManager.addfont(font_path)
plt.rcParams.update({"figure.dpi": 150, "savefig.dpi": 300, "font.size": 10, "font.family": ["SimSun", "Microsoft YaHei", "DejaVu Sans"], "axes.unicode_minus": False})


def save(fig, out: Path, name: str):
    path = out / f"{name}.png"
    fig.savefig(path, dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    return path


def multi_panel(out):
    rng = np.random.default_rng(7)
    x = np.linspace(0, 10, 40)
    y = np.sin(x) + rng.normal(0, 0.12, len(x))
    fig, axes = plt.subplots(2, 3, figsize=(13, 7), constrained_layout=True)
    ax = axes[0, 0]; ax.scatter(x, y, c=x, cmap="Spectral", edgecolors="black", s=28); ax.plot(x, np.sin(x), color=PALETTE[4], lw=1.6); ax.set(xlabel="时间", ylabel="响应值")
    ax = axes[0, 1]; ax.plot(x, np.sin(x), color=PALETTE[0], lw=1.8, label="模型拟合"); ax.fill_between(x, np.sin(x)-.2, np.sin(x)+.2, color=PALETTE[2], alpha=.65, label="置信带"); ax.legend(frameon=False); ax.set(xlabel="时间", ylabel="数值")
    ax = axes[0, 2]; vals = [3.2, 4.8, 5.1, 6.7]; ax.bar(range(4), vals, color=PALETTE[:4], edgecolor="black", linewidth=.8); ax.set_xticks(range(4), ["方案A", "方案B", "方案C", "方案D"]); ax.set(ylabel="评价得分")
    ax = axes[1, 0]; mat = np.corrcoef(np.vstack([x, y, np.cos(x)])); im = ax.imshow(mat, cmap="RdBu_r", vmin=-1, vmax=1); ax.set_xticks(range(3), ["x", "y", "z"]); ax.set_yticks(range(3), ["x", "y", "z"]); fig.colorbar(im, ax=ax, fraction=.046); ax.set_title("", pad=0)
    ax = axes[1, 1]; resid = y - np.sin(x); ax.axhline(0, color="black", lw=.8); ax.scatter(x, resid, c=np.abs(resid), cmap="YlOrRd", edgecolors="black", s=28); ax.set(xlabel="时间", ylabel="残差")
    ax = axes[1, 2]; ax.boxplot([rng.normal(i, .3, 30) for i in [1, 2, 3]], patch_artist=True, boxprops={"facecolor": PALETTE[2], "edgecolor": "black"}); ax.set_xticks([1, 2, 3], ["低", "中", "高"]); ax.set(ylabel="分布")
    return save(fig, out, "01_multi_panel_report")


def pareto(out):
    rng = np.random.default_rng(3)
    a = np.linspace(.5, 10, 70); b = 12 / a + rng.normal(0, .05, len(a)); order = np.argsort(a)
    mask = np.zeros(len(a), dtype=bool); best = math.inf
    for i in order[::-1]:
        if b[i] < best: mask[i] = True; best = b[i]
    fig, ax = plt.subplots(figsize=(8, 6)); ax.scatter(a, b, c=np.where(mask, PALETTE[4], PALETTE[1]), edgecolors="black", s=34, label="候选解"); ax.plot(a[mask], b[mask], color=PALETTE[4], lw=2, marker="o", label="Pareto 前沿"); ax.set(xlabel="目标一", ylabel="目标二"); ax.legend(frameon=False); return save(fig, out, "02_pareto_front")


def surface(out):
    x = np.linspace(-3, 3, 50); y = np.linspace(-3, 3, 50); X, Y = np.meshgrid(x, y); Z = np.sin(X) * np.cos(Y) + .1 * X
    fig = plt.figure(figsize=(13, 6)); ax = fig.add_subplot(1, 2, 1, projection="3d"); surf = ax.plot_surface(X, Y, Z, cmap="Spectral_r", edgecolor="black", linewidth=.15, alpha=.92); ax.set(xlabel="参数 x", ylabel="参数 y", zlabel="响应值"); ax.view_init(28, -125); fig.colorbar(surf, ax=ax, shrink=.65)
    ax2 = fig.add_subplot(1, 2, 2); levels = np.linspace(Z.min(), Z.max(), 14); c = ax2.contourf(X, Y, Z, levels=levels, cmap="Spectral_r"); ax2.contour(X, Y, Z, levels=levels, colors="black", linewidths=.25); ax2.set(xlabel="x", ylabel="y"); fig.colorbar(c, ax=ax2, fraction=.046); fig.tight_layout(); return save(fig, out, "03_surface_contour")


def heatmap(out):
    rng = np.random.default_rng(9); data = rng.normal(size=(10, 8))
    cmap = LinearSegmentedColormap.from_list("bright_academic", ["#2166AC", "#F7FBFF", "#B2182B"])
    fig, ax = plt.subplots(figsize=(9, 7)); im = ax.pcolormesh(data, cmap=cmap, edgecolors="black", linewidth=.45); ax.set_xticks(np.arange(8)+.5, [f"特征{i}" for i in range(1, 9)]); ax.set_yticks(np.arange(10)+.5, [f"样本{i}" for i in range(1, 11)]); ax.tick_params(length=0); [ax.text(j+.5, i+.5, f"{data[i,j]:.1f}", ha="center", va="center", fontsize=7) for i in range(10) for j in range(8)]; fig.colorbar(im, ax=ax, fraction=.046, label="归一化值"); return save(fig, out, "04_advanced_heatmap")


def sensitivity(out):
    labels = ["指标 A", "指标 B", "指标 C", "指标 D", "指标 E"]; vals = np.array([.81, -.62, .48, -.32, .18]); order = np.argsort(vals); fig, ax = plt.subplots(figsize=(8, 5)); colors = [PALETTE[4] if v > 0 else PALETTE[0] for v in vals[order]]; ax.barh(np.arange(len(vals)), vals[order], color=colors, edgecolor="black"); ax.axvline(0, color="black", lw=.8); ax.set_yticks(np.arange(len(vals)), np.array(labels)[order]); ax.set_xlabel("标准化敏感度"); return save(fig, out, "05_sensitivity")


def prediction(out):
    rng = np.random.default_rng(11); x = np.arange(36); actual = 2 + .08*x + np.sin(x/4) + rng.normal(0, .08, len(x)); pred = 2 + .08*x + np.sin(x/4); width = .16 + .01*np.sqrt(x); fig, axes = plt.subplots(2, 1, figsize=(10, 7), sharex=True, gridspec_kw={"height_ratios": [2.2, 1]}, constrained_layout=True); axes[0].plot(x, actual, "o", ms=3.5, color=PALETTE[4], label="观测值"); axes[0].plot(x, pred, color=PALETTE[0], lw=1.8, label="预测值"); axes[0].fill_between(x, pred-width, pred+width, color=PALETTE[2], alpha=.75, label="95% 预测区间"); axes[0].legend(frameon=False, ncol=3); axes[0].set_ylabel("数值"); axes[1].axhline(0, color="black", lw=.7); axes[1].stem(x, actual-pred, linefmt=PALETTE[6], markerfmt="o", basefmt=" "); axes[1].set(xlabel="时间", ylabel="误差"); return save(fig, out, "06_prediction_interval")


def sankey(out):
    fig, ax = plt.subplots(figsize=(10, 6)); ax.axis("off"); left = [(0.08, .72, .18), (0.08, .38, .16), (0.08, .12, .12)]; mid = [(0.46, .64, .22), (0.46, .26, .22)]; right = [(0.82, .68, .20), (0.82, .28, .18)];
    for x, y, h in left + mid + right: ax.add_patch(Rectangle((x, y), .08, h, facecolor=PALETTE[(int(y*10)) % len(PALETTE)], edgecolor="black", lw=.8))
    flows = [((.16, .78), (.46, .74), .10), ((.16, .45), (.46, .42), .08), ((.16, .18), (.46, .32), .06), ((.54, .76), (.82, .78), .13), ((.54, .38), (.82, .38), .11), ((.54, .45), (.82, .75), .05)]
    for (x1, y1), (x2, y2), width in flows: ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle="-|>", mutation_scale=16, linewidth=width*45, color=PALETTE[3], alpha=.55, connectionstyle="arc3,rad=.08"))
    ax.set_xlim(0, 1); ax.set_ylim(0, 1); return save(fig, out, "07_sankey_flow")


def network(out):
    g = nx.Graph(); g.add_weighted_edges_from([("A", "B", 1), ("B", "C", 2), ("A", "D", 2), ("D", "C", 1), ("C", "E", 2), ("B", "E", 5)]); path = nx.shortest_path(g, "A", "E", weight="weight"); pos = nx.spring_layout(g, seed=4); fig, ax = plt.subplots(figsize=(8, 6)); nx.draw_networkx_edges(g, pos, ax=ax, edge_color="#8DA0CB", width=2); nx.draw_networkx_nodes(g, pos, ax=ax, node_color=PALETTE[2], edgecolors="black", node_size=780); nx.draw_networkx_labels(g, pos, ax=ax, font_weight="bold"); nx.draw_networkx_edge_labels(g, pos, edge_labels={(u, v): d["weight"] for u, v, d in g.edges(data=True)}, ax=ax, font_size=8); nx.draw_networkx_edges(g, pos, edgelist=list(zip(path, path[1:])), ax=ax, edge_color=PALETTE[4], width=4); ax.set_axis_off(); return save(fig, out, "08_network_shortest_path")


def inspect(path: Path):
    with Image.open(path) as im:
        dpi = im.info.get("dpi", (0, 0))[0] or 0
        colors = len(im.convert("RGB").resize((80, 80)).getcolors(maxcolors=1000000) or [])
    return {"name": path.name, "exists": path.exists(), "bytes": path.stat().st_size, "dpi": round(float(dpi)), "uniqueColors": colors}


def main():
    p = argparse.ArgumentParser(); p.add_argument("--output", required=True); args = p.parse_args(); out = Path(args.output); out.mkdir(parents=True, exist_ok=True)
    paths = [multi_panel(out), pareto(out), surface(out), heatmap(out), sensitivity(out), prediction(out), sankey(out), network(out)]
    figures = [inspect(x) for x in paths]; status = "PASS" if all(x["exists"] and x["bytes"] > 10_000 and x["dpi"] >= 300 and x["uniqueColors"] > 20 for x in figures) else "FAIL"
    print(json.dumps({"schemaVersion": "modeling-v3.plot-report.1", "status": status, "count": len(figures), "figures": figures}, ensure_ascii=False))
    return 0 if status == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())

