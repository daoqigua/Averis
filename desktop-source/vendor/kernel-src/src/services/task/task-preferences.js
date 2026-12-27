'use strict';

const fs = require('fs');
const path = require('path');

const CHART_PALETTES = Object.freeze({
  academic: Object.freeze({
    label: '学术经典',
    colors: Object.freeze(['#244B6F', '#4F81BD', '#70AD47', '#A5A5A5', '#7F6000']),
    cmap: 'Blues',
  }),
  modern: Object.freeze({
    label: '现代简约',
    colors: Object.freeze(['#111827', '#2563EB', '#0F766E', '#D97706', '#64748B']),
    cmap: 'viridis',
  }),
  highContrast: Object.freeze({
    label: '高对比度',
    colors: Object.freeze(['#000000', '#E69F00', '#0072B2', '#009E73', '#CC79A7']),
    cmap: 'cividis',
  }),
  soft: Object.freeze({
    label: '柔和配色',
    colors: Object.freeze(['#567C8D', '#8BAAAD', '#C7A17A', '#9B8AA6', '#7D8F69']),
    cmap: 'YlGnBu',
  }),
});
const CHART_STYLE_SIGNATURE = '"任务级图表样式由 Parse 根据“图表配色”设置生成。';

function isEnabled(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function cleanText(value, maxLength = 200) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function enabledText(settings, enabledKey, valueKey, maxLength) {
  return isEnabled(settings[enabledKey]) ? cleanText(settings[valueKey], maxLength) : '';
}

function normalizeTaskPreferences(input = {}, project = {}) {
  const settings = input && typeof input === 'object' ? input : {};
  const writingLang = settings.writingLang === 'en' ? 'en' : 'zh';
  const requestedPalette = cleanText(settings.chartPalette, 40) || 'academic';
  const chartPalette = Object.prototype.hasOwnProperty.call(CHART_PALETTES, requestedPalette)
    ? requestedPalette
    : 'academic';
  const stylePrompt = enabledText(settings, 'enableStyle', 'stylePrompt', 150);

  return {
    schemaVersion: 2,
    team: {
      code: typeof project.team === 'string' ? cleanText(project.team, 24) : enabledText(settings, 'enableTeamCode', 'teamCode', 80),
      group: typeof project.group === 'string' ? cleanText(project.group, 80) : enabledText(settings, 'enableGroup', 'group', 80),
      problemNumber: enabledText(settings, 'enableProblemNum', 'problemNumber', 40),
    },
    writingLang,
    style: {
      enabled: !!stylePrompt,
      prompt: stylePrompt,
    },
    chartPalette,
    chartPaletteEnabled: isEnabled(settings.enableChartPalette),
  };
}

function buildPreferencePrompt(preferences) {
  const lines = [
    '--- 当前任务的求解偏好（仅应用下列已启用项）---',
    preferences.writingLang === 'en'
      ? '【论文语言】全文使用英文撰写，包括论文正文、图表标题、表格标题、摘要与关键词。'
      : '【论文语言】全文使用中文撰写，包括论文正文、图表标题、表格标题、摘要与关键词。',
  ];

  const team = preferences.team || {};
  const teamLines = [
    team.code ? '队伍编号：' + team.code : '',
    team.group ? '组别：' + team.group : '',
    team.problemNumber ? '题号：' + team.problemNumber : '',
  ].filter(Boolean);
  if (teamLines.length) {
    lines.push('', '【论文封面】只写入以下由用户启用的队伍信息：', ...teamLines.map(line => '- ' + line));
  }

  if (preferences.style && preferences.style.enabled) {
    lines.push('', '【生成风格】在满足题目、竞赛模板与学术规范的前提下执行：', preferences.style.prompt);
  }

  if (preferences.chartPaletteEnabled) {
    const palette = CHART_PALETTES[preferences.chartPalette] || CHART_PALETTES.academic;
    lines.push(
      '',
      '【图表配色：' + palette.label + '】',
      '- 所有新生成的 Python 图表必须统一使用以下分类色序列：' + palette.colors.join(', '),
      '- 连续型热力图、等高线和曲面图默认使用 `' + palette.cmap + '` 色图。',
      '- 不要使用 matplotlib 默认 tab10、默认首色或每个子图自行换色；颜色顺序必须与数据类别稳定对应。',
      '- 绘图脚本应执行 `from parse_chart_style import apply_parse_chart_style; apply_parse_chart_style()`，该文件由任务启动时生成。',
      '- 保留当前规则要求的黑色细边框、字体、分辨率、布局与可读性；配色不得覆盖竞赛模板中的硬性要求。'
    );
  }

  return lines.join('\n');
}

function buildChartStyleModule(palette) {
  const colors = JSON.stringify(palette.colors);
  return [
    CHART_STYLE_SIGNATURE,
    'import matplotlib as mpl',
    '',
    'PALETTE = ' + colors,
    'COLORMAP = ' + JSON.stringify(palette.cmap),
    '',
    'def apply_parse_chart_style():',
    '    mpl.rcParams["axes.prop_cycle"] = mpl.cycler(color=PALETTE)',
    '    mpl.rcParams["image.cmap"] = COLORMAP',
    '    mpl.rcParams["figure.facecolor"] = "white"',
    '    mpl.rcParams["axes.facecolor"] = "white"',
    '    mpl.rcParams["savefig.facecolor"] = "white"',
    '    return PALETTE',
    '',
  ].join('\n');
}

function writeTaskPreferenceSnapshot(workDir, preferences) {
  const solveDir = path.join(workDir, '求解');
  fs.mkdirSync(solveDir, { recursive: true });
  const snapshot = {
    ...preferences,
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(solveDir, 'task-preferences.json'),
    JSON.stringify(snapshot, null, 2) + '\n',
    'utf8'
  );
  if (snapshot.chartPaletteEnabled) {
    fs.writeFileSync(
      path.join(solveDir, 'parse_chart_style.py'),
      buildChartStyleModule(CHART_PALETTES[snapshot.chartPalette] || CHART_PALETTES.academic),
      'utf8'
    );
  } else {
    const stylePath = path.join(solveDir, 'parse_chart_style.py');
    try {
      if (fs.existsSync(stylePath) &&
          fs.readFileSync(stylePath, 'utf8').startsWith(CHART_STYLE_SIGNATURE)) {
        fs.unlinkSync(stylePath);
      }
    } catch {}
  }
  return snapshot;
}

module.exports = {
  CHART_PALETTES,
  normalizeTaskPreferences,
  buildPreferencePrompt,
  writeTaskPreferenceSnapshot,
};
