// parse — 内置 / 外部资源路径查找（TinyTeX / Python / parse_env 统一入口）
// 原 latex.js / python.js 各有一份相同实现（改路径必须两处同步的坑），
//   现抽成共享模块：改资源查找路径只需改这一处。
// 外部"集成环境" parse_env —— Python/TinyTeX 从 assets 移出到外部目录，
//   软件启动时**分层自动检测**（见 getAppEnvRoots），也支持用户手动「指定目录」兜底。
//   软件更新只替换主体，环境（parse_env）长期留存；手动指定路径存数据库，重装/换位置后仍生效。
const path = require('path');
const fs = require('fs');

let _appEnvRootsCache = null;
let _configuredAppEnvPath = '';

// ── 手动指定（优先级最高）──
// 由 bootstrap 启动时读数据库 appEnvPath 设置调用；check-environment 每次检测时同步。
// 设置后重置缓存，使 getAppEnvDir()/getAssetCandidates() 立即按新路径重算。
// 路径归一化：修掉「手动指定仍失效」——文件夹对话框偶尔带回尾部斜杠/大小写不一致，导致
//   与后续 _appEnvLooksValid / isPathInsideAppEnv 的 path.join、resolve 比对失配而判空。
let _onEnvChange = null;   // 环境路径变更时的回调（python.js 注册，用于刷新其状态缓存）
function setEnvStatusReset(fn) { _onEnvChange = (typeof fn === 'function') ? fn : null; }
function setConfiguredAppEnvPath(p) {
  let norm = '';
  if (p && typeof p === 'string') {
    norm = p.trim();
    if (norm.length > 1) norm = norm.replace(/[\\/]+$/, '');   // 去尾部分隔符，避免 C:\x\ 与 C:\x 不一致
    try { norm = path.normalize(norm); } catch {}
  }
  const changed = _configuredAppEnvPath !== norm;
  _configuredAppEnvPath = norm;
  _appEnvRootsCache = null;
  if (changed) {
    try { if (typeof _onEnvChange === 'function') _onEnvChange(); } catch {}
  }
}

// 从 base 起逐级往父目录找 <dirName>（共 levels 级；配合 existsSync 即可覆盖"软件与 parse_env 同放一个文件夹"）
function _walkUp(base, dirName, levels) {
  const out = [];
  let cur = base;
  for (let i = 0; i < levels && cur; i++) {
    out.push(path.join(cur, dirName));
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

// 软件所在目录集合（开发态项目根 / 打包后的 app 目录 / 进程 cwd），用于向外定位 parse_env
function _getEnvBaseDirs() {
  const bases = [];
  const add = (p) => { if (p && !bases.includes(p)) bases.push(p); };
  try { add(process.execPath ? path.dirname(process.execPath) : null); } catch {}   // 打包后 exe 所在目录（软件同目录最可靠）
  try { add(path.join(__dirname, '..', '..')); } catch {}                 // 开发态项目根
  try { if (process.resourcesPath) add(path.dirname(process.resourcesPath)); } catch {} // 打包后 resources 上级 app 目录
  try { add(process.cwd()); } catch {}                                   // 进程 cwd 兜底
  return bases;
}

// 扫 base 的一级子目录：把「parse_env」/「含 python-env 或 TinyTeX 的目录」也纳入候选，
// 以便 parse_env 被改名、或包在一层容器里（如 <软件>/环境/parse_env）仍能识别。
function _scanChildrenForEnv(base, add) {
  try {
    if (!base || !fs.existsSync(base)) return;
    for (const name of fs.readdirSync(base)) {
      const child = path.join(base, name);
      try { if (!fs.statSync(child).isDirectory()) continue; } catch { continue; }
      const lower = name.toLowerCase();
      if (lower === 'parse_env') { add(child); continue; }
      if (fs.existsSync(path.join(child, 'python-env')) ||
          fs.existsSync(path.join(child, 'TinyTeX')) ||
          fs.existsSync(path.join(child, 'pandoc'))) add(child);
    }
  } catch {}
}

// 与软件同目录的内置集成环境（写死调用）：用户把 parse_env 放在软件所在目录，点开即用、不再依赖分层检测。
//   覆盖"软件与 parse_env 同放一个文件夹"。信任标准放宽为「存在且有任一环境组件子目录」
//   （python-env / TinyTeX / pandoc），不再苛求 python.exe 等内层文件——避免"检测不到/时好时坏"的误判。
function _getBundledEnvDir() {
  for (const base of _getEnvBaseDirs()) {
    try {
      const p = path.join(base, 'parse_env');
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        if (fs.existsSync(path.join(p, 'python-env')) ||
            fs.existsSync(path.join(p, 'TinyTeX')) ||
            fs.existsSync(path.join(p, 'pandoc'))) return p;
      }
    } catch {}
  }
  return '';
}

// ── 外部集成环境（parse_env）根目录候选（按优先级；不要求存在）──
function getAppEnvRoots() {
  if (_appEnvRootsCache) return _appEnvRootsCache;
  const roots = [];
  const add = (p) => { if (p && !roots.includes(p)) roots.push(p); };

  // 0) 用户手动指定（集成环境设置里「指定目录」，存数据库，最优先）
  if (_configuredAppEnvPath) {
    add(_configuredAppEnvPath);
    // 容错：把层级偏选（选进容器上级 / 选进 python-env）回溯到真正的 parse_env 根，一并作为候选，
    //   使 getAssetCandidates / python.js / latex.js 都能照常命中，修掉「手动指定后仍失效/反复掉」。
    const _loc = _locateValidEnv(_configuredAppEnvPath);
    if (_loc) add(_loc);
  }

  // 0.5) 同目录内置 parse_env：写死、存在即置顶（最可靠，不再依赖后续分层检测的排序/缓存）
  const bundled = _getBundledEnvDir();
  if (bundled) add(bundled);

  // 1) 从软件所在目录向外（上+下）找：软件与 parse_env 同放一个分发文件夹 / 放在上级 / 放在软件内
  //    扩展：parse_env 可能被改名，或包在一层容器目录（如「环境/parse_env」）里，
  //      所以除了逐级向父目录走，还直接扫 base 的一级子目录（命中的目录会被后续校验兜底）。
  for (const base of _getEnvBaseDirs()) {
    for (const p of _walkUp(base, 'parse_env', 8)) add(p);
  }
  for (const base of _getEnvBaseDirs()) _scanChildrenForEnv(base, add);

  // 2) 各磁盘根目录（C:\parse_env、D:\parse_env…）：逐字母探测存在的盘符，再拼 parse_env
  try {
    for (let i = 65; i <= 90; i++) {
      const letter = String.fromCharCode(i);
      const drive = letter + ':\\';
      try { if (fs.existsSync(drive)) add(path.join(drive, 'parse_env')); } catch {}
    }
  } catch {}

  // 3) 常见用户目录（桌面 / 文档 / 下载 / 用户主目录）+ userData 兜底
  try {
    const { app } = require('electron');
    for (const name of ['desktop', 'documents', 'downloads', 'home']) {
      try { const dir = app.getPath(name); if (dir) add(path.join(dir, 'parse_env')); } catch {}
    }
    try { add(path.join(app.getPath('userData'), 'parse_env')); } catch {}
  } catch {}

  // 4) 兼容原约定：开发态项目同级 / 打包态软件同级或软件内
  try { add(path.join(__dirname, '..', '..', '..', 'parse_env')); } catch {}
  try {
    if (process.resourcesPath) {
      add(path.join(process.resourcesPath, '..', '..', 'parse_env'));
      add(path.join(process.resourcesPath, '..', 'parse_env'));
    }
  } catch {}

  _appEnvRootsCache = roots;
  return roots;
}

// 目录是否为"有效" parse_env：内含 Python / TinyTeX / pandoc 任一组件即算数（避免撞上同名空文件夹误判，
//   也避免只剩单个组件残缺时被误判为无效）。python-env 兼容 win-x64 / win64 / x64 等不同子目录名。
function _appEnvLooksValid(root) {
  if (!root) return false;
  try {
    const pyBase = path.join(root, 'python-env');
    if (fs.existsSync(pyBase)) {
      if (fs.existsSync(path.join(pyBase, 'win-x64', 'python.exe'))) return true;
      // 兼容 python-env 下其它子目录（win64 / x64 / 直接放 python.exe）
      if (fs.existsSync(path.join(pyBase, 'python.exe'))) return true;
      try {
        for (const sub of fs.readdirSync(pyBase)) {
          if (fs.existsSync(path.join(pyBase, sub, 'python.exe'))) return true;
        }
      } catch {}
    }
    if (fs.existsSync(path.join(root, 'TinyTeX', 'bin', 'windows', 'xelatex.exe'))) return true;
    if (fs.existsSync(path.join(root, 'pandoc', 'pandoc.exe'))) return true;
  } catch {}
  return false;
}

// 手动指定路径的层级容错：用户「指定目录」时往往选偏一层——选进容器上一层（其下才是 parse_env）、
//   或选得过深（直接点进 python-env / win-x64）。这里在指定路径上向上/向下回溯最多 3 层，找到真正的
//   parse_env 根再返回；彻底修掉「手动装配了位置也老是掉」——用户明明选对了目录却在 UI 里一直显示「未找到」。
function _locateValidEnv(root) {
  if (!root) return null;
  if (_appEnvLooksValid(root)) return root;
  // root 本身是容器的上一层：其下嵌套 parse_env 子目录
  try { const child = path.join(root, 'parse_env'); if (_appEnvLooksValid(child)) return child; } catch {}
  // 选得过深：向上最多 3 层回溯
  let cur = root;
  for (let i = 0; i < 3 && cur; i++) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    if (_appEnvLooksValid(cur)) return cur;
    try { const c = path.join(cur, 'parse_env'); if (_appEnvLooksValid(c)) return c; } catch {}
  }
  return null;
}

// 第一个有效的 parse_env 根目录（未找到返回 null）
function getAppEnvDir() {
  const roots = getAppEnvRoots();
  // 0) 手动指定路径：用容错回溯（用户切了自己的环境，优先按它走，内置环境随之让位）
  if (_configuredAppEnvPath && roots.length) {
    const located = _locateValidEnv(roots[0]);
    if (located) return located;
  }
  // 0.5) 同目录内置 parse_env：写死、存在即信任（点开软件即有集成环境，不依赖分层检测）
  const bundled = _getBundledEnvDir();
  if (bundled) return bundled;
  // 1) 自动检测候选：严格校验
  for (const root of roots) {
    if (_appEnvLooksValid(root)) return root;
  }
  return null;
}

// 路径是否位于 parse_env 内
function isPathInsideAppEnv(p) {
  if (!p) return false;
  const n = path.resolve(p).replace(/\\/g, '/').toLowerCase();
  for (const root of getAppEnvRoots()) {
    const r = path.resolve(root).replace(/\\/g, '/').toLowerCase();
    if (n === r || n.startsWith(r + '/')) return true;
  }
  return false;
}

// 环境来源标记：appenv（外部集成环境）/ bundled（内置 assets）/ userdata（旧部署兜底）/ custom
function detectEnvSource(p) {
  if (!p) return 'none';
  if (isPathInsideAppEnv(p)) return 'appenv';
  const n = path.resolve(p).replace(/\\/g, '/').toLowerCase();
  if (n.indexOf('/assets/') !== -1) return 'bundled';
  if (n.indexOf('/appdata/') !== -1 || n.indexOf('/userdata/') !== -1 || n.indexOf('/runtime/') !== -1) return 'userdata';
  return 'custom';
}

function getAssetCandidates(relativeAssetPath, options = {}) {
  const includeAsar = options.includeAsar === true;
  const candidates = [];
  const add = (p) => {
    if (p && !candidates.includes(p)) candidates.push(p);
  };

  // 外部集成环境（parse_env）优先：环境移出 assets 后，运行时自动检测 parse_env 并优先加载
  for (const root of getAppEnvRoots()) {
    add(path.join(root, relativeAssetPath));
  }

  try {
    if (process.resourcesPath) {
      // extraResources 或未打进 asar 时常见位置
      add(path.join(process.resourcesPath, 'assets', relativeAssetPath));
      // 仅文本/配置类资源允许直接从 app.asar 内读取
      if (includeAsar) {
        add(path.join(process.resourcesPath, 'app.asar', 'assets', relativeAssetPath));
      }
      // asarUnpack 后的真实可执行资源位置
      add(path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', relativeAssetPath));
      // 某些打包配置会把 app 目录完整放在 resources/app
      add(path.join(process.resourcesPath, 'app', 'assets', relativeAssetPath));
    }
    // 跨设备（）：loader 重定向 resourcesPath 到临时目录，TinyTeX/Python 仍在真实
    //   resources/app.asar.unpacked。PARSE_REAL_RESOURCES 由 loader 注入为真实 resources 目录。
    const realResources = process.env.PARSE_REAL_RESOURCES || '';
    if (realResources) {
      add(path.join(realResources, 'app.asar.unpacked', 'assets', relativeAssetPath));
      add(path.join(realResources, 'assets', relativeAssetPath));
    }
  } catch {}

  // 开发环境：src/env/assets.js -> 项目根/assets
  add(path.join(__dirname, '..', '..', 'assets', relativeAssetPath));

  return candidates;
}

module.exports = {
  getAssetCandidates, getAppEnvRoots, getAppEnvDir, isPathInsideAppEnv, detectEnvSource,
  setConfiguredAppEnvPath, setEnvStatusReset,
};
