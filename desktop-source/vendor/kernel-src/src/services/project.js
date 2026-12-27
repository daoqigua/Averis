// parse — 模板/项目管理服务（模板 = rules-library/templates.json 中的组合）
const path = require('path');
const fs = require('fs');
const { normalizeTaskPreferences } = require('./task/task-preferences');

let _ctx = null;

function init(ctx) {
  _ctx = ctx;
}

// 模板列表：读 templates.json（组合：主名 + 求解规则 + 论文规则），不再扫 projects/ 目录
function listTemplates() {
  const ctx = _ctx;
  try {
    const lib = ctx.rulesLib;
    const tpls = (lib && lib.listTemplates ? lib.listTemplates() : []);
    const current = ctx.getProjectPath() || '';
    const templates = tpls.map(t => ({
      name: t.name, solveScheme: t.solveScheme, paperFormat: t.paperFormat,
      solveMissing: !!t.solveMissing, paperMissing: !!t.paperMissing,
      source: t.source || 'builtin',
      desc: t.desc || '',
      isCurrent: t.name === current
    }));
    return { success: true, templates, currentTemplateName: current };
  } catch (err) { return { success: false, error: err.message }; }
}

// 读取指定模板的说明 Markdown（rules-library/descriptions/<模板名>.md）
//   为空说明该模板暂无说明文件，渲染端据此显示占位提示
function getTemplateDescription(name) {
  const ctx = _ctx;
  try {
    const lib = ctx.rulesLib;
    if (!lib || !lib.getTemplateDescription) return { success: false, error: '规则库不可用' };
    const r = lib.getTemplateDescription(name);
    if (!r || !r.ok) return { success: false, error: (r && r.error) || '读取说明失败' };
    return { success: true, name: r.name, text: r.text || '' };
  } catch (err) { return { success: false, error: err.message }; }
}

// 模板详情中心：聚合组合配置 + 说明文档 + 论文组成 + 求解规则模块（全部来自真实文件）
function getTemplateDetails(name) {
  const ctx = _ctx;
  try {
    const lib = ctx.rulesLib;
    if (!lib || !lib.getTemplateDetails) return { success: false, error: '规则库不可用' };
    const r = lib.getTemplateDetails(name);
    if (!r || !r.ok) return { success: false, error: (r && r.error) || '读取模板详情失败' };
    return { success: true, details: r };
  } catch (err) { return { success: false, error: err.message }; }
}

// 切换当前模板：按模板名（比赛名），写入 DB current_project
function setCurrentTemplate(templateName) {
  const ctx = _ctx;
  if (ctx.isRunning && ctx.isRunning()) {
    return { success: false, error: '运行中无法切换模板，请先中止任务' };
  }
  const name = String(templateName || '').trim();
  if (!name) return { success: false, error: '模板名称不能为空' };
  // 模板身份不能改写正在选中的项目目录。
  try {
    const db = ctx.db;
    if (db && typeof db.setState==='function')db.setState('current_template',name);
  } catch {}
  return { success: true, templateName: name };
}

// 注入有效的封面信息到论文模板。
//   学校、队员和指导老师已从求解设置移除，保留同名宏的空白写入，
//   用于清理旧论文中可能残留的个人信息。
function injectTeamInfo(teamCode, problemNumber, snapshot, workDir) {
  const ctx = _ctx;
  try {
    const root = workDir || ctx.getWorkDir();
    const paperTex = path.join(root, '论文', '论文.tex');
    if (!fs.existsSync(paperTex)) return { success: false, error: '论文模板不存在' };
    let content = fs.readFileSync(paperTex, 'utf-8');
    if (require('./task/survey-prompt').isSurveyWorkspace(root)) return { success: true, unchanged: true };

    // 读取当前仍启用的队伍信息设置（队伍编号/组别/题号）
    // 必须走 getAllSettings()（自动解密），直接读 r.value 拿到的是 AES-GCM 密文，
    //   会写进封面 \group{} 等宏导致编译出来是一串 hex 乱码（见 P1: 封面乱码修复）
    let s = {};
    if (!snapshot) try { s = ctx.db.getAllSettings(); } catch {}

    const preferences = snapshot || normalizeTaskPreferences(s);
    const enabledTeam = preferences.team;
    const escapeLatex = function(value) {
      const escaped = {
        '\\': '\\textbackslash{}',
        '{': '\\{',
        '}': '\\}',
        '%': '\\%',
        '$': '\\$',
        '&': '\\&',
        '#': '\\#',
        '_': '\\_',
        '^': '\\textasciicircum{}',
        '~': '\\textasciitilde{}',
      };
      return String(value == null ? '' : value).replace(/[\\{}%$&#_^~]/g, ch => escaped[ch]);
    };
    const values = {
      tihao: escapeLatex(enabledTeam.problemNumber || (s.enableProblemNum ? problemNumber : '')),
      baominghao: escapeLatex(enabledTeam.code || (s.enableTeamCode ? teamCode : '')),
      group: escapeLatex(enabledTeam.group),
      schoolname: '',
      membera: '',
      memberb: '',
      memberc: '',
      supervisor: ''
    };

    // 更新已存在的宏；缺失的收集后插入到 \begin{document} 之后（须在封面渲染前设置 token）
    let missingBlock = '';
    for (const name in values) {
      if (snapshot && !['tihao','baominghao','group'].includes(name)) continue;
      const re = new RegExp('\\\\' + name + '\\{(?:\\\\.|[^{}\\\\]|\\{\\})*\\}', 'g');
      if (re.test(content)) {
        content = content.replace(re, () => '\\' + name + '{' + values[name] + '}');
      } else {
        missingBlock += '\\' + name + '{' + values[name] + '}\n';
      }
    }
    if (!snapshot && missingBlock) {
      if (/\\begin\{document\}/.test(content)) {
        content = content.replace(/\\begin\{document\}/, '\\begin{document}\n' + missingBlock);
      } else {
        content = missingBlock + content;
      }
    }

    // 兼容旧占位符
    content = content.replace(/\\teamcode\{(?:\\.|[^{}\\]|\{\})*\}/g, () => '\\teamcode{' + values.baominghao + '}');
    content = content.replace(/\\problemnumber\{(?:\\.|[^{}\\]|\{\})*\}/g, () => '\\problemnumber{' + values.tihao + '}');

    // 只有内容真正变化才写盘。每次启动重写会把用户手动改过的封面/正文当作"被改乱"；
    //   对比原内容，无变化直接返回（也避免无意义地刷新 mtime 触发实时面板重载）。
    const original = fs.readFileSync(paperTex, 'utf-8');
    if (content === original) {
      return { success: true, unchanged: true };
    }
    fs.writeFileSync(paperTex, content, 'utf-8');
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

function writeTask(task) {
  const ctx = _ctx;
  try {
    const workDir = ctx.getWorkDir();
    if (fs.existsSync(workDir)) {
      const file = path.join(workDir, 'task.json');
      const payload = { ...task };
      const taskExisted = fs.existsSync(file);
      let previous = null;
      try {
        previous = taskExisted ? JSON.parse(fs.readFileSync(file, 'utf-8')) : null;
      } catch {}
      // The semantics/domain declarations are an optional plugin. New tasks are
      // explicitly disabled; an existing task keeps whatever it declared.
      if (payload.semanticsContractEnabled == null) {
        payload.semanticsContractEnabled = previous?.semanticsContractEnabled === true;
      }
      if (payload.semanticsContractVersion == null && previous?.semanticsContractVersion != null) {
        payload.semanticsContractVersion = previous.semanticsContractVersion;
      }
      if (payload.generalCapabilityContractVersion == null) {
        // Only new workspaces opt into the enforced capability contract.
        // Re-opening a historical task must not silently turn all of its
        // missing evidence into a new hard failure.
        if (taskExisted) {
          if (previous?.generalCapabilityContractVersion != null) {
            payload.generalCapabilityContractVersion = previous.generalCapabilityContractVersion;
          }
        } else {
          payload.generalCapabilityContractVersion = 1;
        }
      }
      fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf-8');
    }
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

module.exports = { init, listTemplates, getTemplateDescription, getTemplateDetails, setCurrentTemplate, injectTeamInfo, writeTask };
