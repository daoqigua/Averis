// parse — 外挂规则库加载器
// 规则库位于顶层 rules-library/external/（并入统一规则库；rootDir：dev=项目根，打包=userData），由 index.md 索引驱动。
// 加载原则（优先级从高到低）：系统铁律 > 项目 CLAUDE.md > 外挂规则 > 推理强度 > 用户指令
// 外挂规则一律作为【补充约束】注入，绝不覆盖项目内部约束；冲突时以内部约束为准。
const path = require('path');
const fs = require('fs');
const RULES_DIR = path.resolve(__dirname, '../../../rules-library/external');

// ── 解析 index.md 表格（| a | b | c |...），返回规则行 ──
function parseIndex(mdText) {
  const rows = [];
  const lines = String(mdText || '').split('\n');
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    const cells = t.split('|').map(c => c.trim());
    cells.pop(); cells.shift(); // 去掉首尾空 cell
    if (cells.length < 6) continue;
    // 跳过表头行（第一列 ID）与分隔行（全 -）
    if (/^id$/i.test(cells[0])) continue;
    if (/^-+$/.test(cells[1])) continue;
    rows.push({
      id: cells[0], category: cells[1], file: cells[2],
      mode: cells[3], desc: cells[4], enabled: cells[5],
    });
  }
  return rows;
}

// ── 判断某规则是否适用于当前任务模式/强度 ──
function modeMatches(ruleMode, taskMode, effort) {
  const modes = String(ruleMode || '').split('/').map(s => s.trim()).filter(Boolean);
  if (!modes.length) return false;
  const modeKey = taskMode === 'modify' ? '修改' : '求解';
  if (modes.includes('全部')) return true;
  if (modes.includes(modeKey)) return true;
  // 求解-最高强度：仅最高推理强度求解时加载
  if (modes.includes('求解-最高强度') && modeKey === '求解' && effort === 'xhigh') return true;
  return false;
}

// 分类名 → 阶段标签（去掉数字前缀：01-solving → solving）
function stageLabel(category) {
  return String(category || '').replace(/^\d+-/, '').trim();
}

// ── 加载外挂规则：仅在最高强度接入；按任务模式自动选择索引中启用的规则 ──
//   中等/高：只执行项目内部约束，不接受任何外部规则接入。
function loadExternalRules(taskMode, effort, rulesDir = RULES_DIR) {
  if (effort !== 'xhigh') return ''; // 外挂规则只在最高强度加载
  try {
    const indexPath = path.join(rulesDir, 'index.md');
    if (!fs.existsSync(indexPath)) return '';
    const indexText = fs.readFileSync(indexPath, 'utf-8');
    const rows = parseIndex(indexText);
    const sections = [];

    for (const row of rows) {
      if (!row.enabled || row.enabled.trim() !== '✓') continue;
      if (!modeMatches(row.mode, taskMode, effort)) continue;
      const filePath = path.join(rulesDir, row.category, row.file);
      if (!fs.existsSync(filePath)) { console.warn('parse: 外挂规则文件缺失:', filePath); continue; }
      const content = fs.readFileSync(filePath, 'utf-8').trim();
      if (!content) continue;

      const stage = stageLabel(row.category);
      const sourceFile = 'rules-library/external/' + row.category + '/' + row.file;
      let section = '\n\n════ 外挂规则 · ' + stage + '（' + (row.desc || '补充约束') + '）════\n';
      section += '【来源文件：' + sourceFile + '】请直接按本文件内容执行，不要另找。\n';
      section += '【约束层级：补充约束】本规则优先级低于项目内部约束（系统铁律 / 项目 CLAUDE.md）。' +
        '与项目内部约束冲突时，一律以项目内部约束为准，并在报告中如实说明冲突点，不要自行裁决。\n';
      section += content;
      sections.push(section);
    }

    return sections.join('\n');
  } catch (e) {
    console.warn('parse: 加载外挂规则失败:', e.message);
    return '';
  }
}

// ── 档位关键字映射 ──
const INTENSITY_HEADERS = { low: '低', medium: '中等', high: '高', xhigh: '最高' };

// ── 加载求解强度（启动嘱咐）：按当前档位从 solve-intensity.md 取对应说明 ──
function loadSolveIntensity(effort, rulesDir = RULES_DIR) {
  try {
    const fp = path.join(rulesDir, 'solve-intensity.md');
    if (!fs.existsSync(fp)) return '';
    const key = INTENSITY_HEADERS[effort];
    if (!key) return '';
    const lines = fs.readFileSync(fp, 'utf-8').split('\n');
    let body = [];
    let inSection = false;
    for (const line of lines) {
      const m = line.match(/^##\s*([^\s（(]+)/);
      if (m) {
        if (inSection) break; // 已到下一档，结束
        if (m[1] === key) inSection = true;
        continue;
      }
      if (inSection) body.push(line);
    }
    const text = body.join('\n').trim();
    if (!text) return '';
    return '\n\n════ 求解强度 · ' + key + '（当前档位启动嘱咐，必须遵守） ════\n' + text;
  } catch (e) {
    console.warn('parse: 读取求解强度配置失败:', e.message);
    return '';
  }
}

module.exports = { loadExternalRules, loadSolveIntensity, RULES_DIR };
