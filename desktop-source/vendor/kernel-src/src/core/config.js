// parse — 全局配置
const path = require('path');

module.exports = {
  projectsDirName: 'Workspace-Extend',
  // 协作共享空间目录名（与 workspace/ 同级，按项目名分子目录）
  collabSharedDirName: 'Workspace-Share',
  // 默认窗口尺寸略大于最小尺寸(1140×780)，保证主页信息区完整显示
  windowWidth: 1440,
  windowHeightCollapsed: 864,
  maxTurns: 2000,
  modifyMaxTurns: 500,
  totalTimeoutMs: 72 * 60 * 60 * 1000,   // 总时限放宽到 3 天（仅兜底，正常求解不会触发）
  // 无响应超时（最后兜底）：3h 完全无任何消息才中止。长推理/流式大输出/网络慢都会持续更新 lastActivity，
  //   正常不会被触发；只用于真"卡死"，不会掐断正在输出的任务。
  stuckTimeoutMs: 3 * 60 * 60 * 1000,
  // 单条 Bash/Python 工具时限放宽到 1 天：长优化/大脚本/编译可能跑很久，原 30min/2h 会把"运行代码到一半"掐断。
  //   工具完成与否仍由 agent 按逻辑推进，不再因单次工具超时而中断整个任务。
  bashToolTimeoutMs: 24 * 60 * 60 * 1000,
  // 上下文压缩触发控制（注入 claude-code 环境变量，见 runner.buildAgentEnv）
  //   长任务里默认 ~95% 才压缩，接近上限时易触发"硬顶报错/抖动"；
  //   温和方案：提前到 75% 让模型始终留足余量，避免"搜索把上下文顶满→压缩中断→恢复后简化收尾"。
  //   若压缩频繁打断任务可回调到 90%；0 = 交给 claude-code 默认。
  contextCompactPct: 75,     // 压缩触发阈值（%），注入 CLAUDE_AUTOCOMPACT_PCT_OVERRIDE；0 = 交给 claude-code 默认
  contextCompactWindow: 0,   // 自定义上下文窗口（tokens），注入 CLAUDE_CODE_AUTO_COMPACT_WINDOW；0 = 不设置

  // ── 端口（各服务动态顺延的起始值，避免端口被占时功能失效）──
  ports: {
    proxyStart: 3456,        // 本地 API 代理起始端口（被占顺延，见 services/proxy.js）
    collabWs: 45231,         // 局域网协作 WS 主端口（services/collab-server.js）
    collabDiscover: 45232,   // 局域网协作 UDP 发现端口（collab-server.js / collab-client.js）
  },

  // ── 默认模型 / 文件名 / 冷静期 ──
  defaultModel: 'deepseek-flash',   // 未配置模型时的兜底模型名
  // 首页和任务收尾共用的高峰价格目录。这里只做估算，不代表服务端真实账单。
  modelingCostRates: {
    currency: 'CNY',
    priceCatalog: [
      {
        provider: 'deepseek',
        model: 'deepseek-flash',
        currency: 'CNY',
        priceVersion: 'official-peak-2026-11',
        inputPer1k: 0.002,
        outputPer1k: 0.008,
        cacheReadPer1k: 0.00004,
        cacheWritePer1k: 0,
      },
      {
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
        currency: 'CNY',
        priceVersion: 'official-peak-2026-11',
        inputPer1k: 0.009,
        outputPer1k: 0.027,
        cacheReadPer1k: 0.0003,
        cacheWritePer1k: 0,
      },
    ],
  },
  taskMemoryFile: '任务记忆.md',               // agent 滚动维护的任务笔记文件名（兼容老任务）
  // 记忆独立：每个工作区下双文件，按模式分别存储
  //   solve 模式 → 任务记忆.solve.md / .parse-ws.solve.json
  //   modify 模式 → 任务记忆.modify.md / .parse-ws.modify.json
  //   旧 .parse-ws.json / 任务记忆.md 自动迁移到 solve 版本
  getTaskMemoryFile: function (mode) {
    return mode === 'modify' ? '任务记忆.modify.md' : '任务记忆.solve.md';
  },
  getWsStateFile: function (mode) {
    return mode === 'modify' ? '.parse-ws.modify.json' : '.parse-ws.solve.json';
  },
  // 扫描工作区时按优先级检查的状态文件名（solve 优先，老 .parse-ws.json 兜底）
  //   历史/文件列表/系统状态等只读场景遍历此数组，取第一个存在的文件
  wsStateScanFiles: ['.parse-ws.solve.json', '.parse-ws.json'],
  workspaceGraceMs: 24 * 3600 * 1000,          // 新建工作区的"冷静期"：创建 24h 内不清理（bootstrap cleanupUncommitted）

  // ── 插件包（.parse-plugin）验签/解密常量 ──
  // 自定义插件格式：魔数 MRPK + AES-256-GCM 加密内容（防随意解包）+ Ed25519 签名（只有私钥可签，防冒名/篡改）。
  // 这两把 key 必须【固定不变】——它们是跨版本通用的唯一依据，随版本轮换会让旧版安装的插件失效。
  // 当前为正式密钥（用 scripts/pack-plugin.js --gen-key 生成）；对应私钥在 签名密钥，只留打包端，绝不进软件。
  parsePluginMagic: 'MRPK',                     // 容器魔数（4 字节）
  parsePluginVersion: 1,                        // 容器格式版本
  // 内容加密密钥（hex，32 字节 = AES-256-GCM 的 key）
  parsePluginSecret: 'f4e816f2ac43f1cdf41bcf3e3226db1930ca3781a52e01acadb67eaf57b18559',
  // Ed25519 验签公钥（PEM，SPKI 格式）——只做验签，私钥永不进软件
  parsePluginPublicKey: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAvxzNlGb237GgKrq5IoBF4P6Vil4kIJeXNP4nFrsXLtQ=\n-----END PUBLIC KEY-----\n',
};
