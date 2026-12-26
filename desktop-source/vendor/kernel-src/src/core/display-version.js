'use strict';

// 用户可见版本号与内部构建版本分离。内部 package.json 版本继续用于
// 更新兼容和资源版本判断；界面、窗口标题和数据目录统一使用这里的显示版本。
const DISPLAY_VERSION = '3.0.0';
const DISPLAY_LABEL = 'Parse v' + DISPLAY_VERSION;
const DATA_DIR_NAME = 'parse-' + DISPLAY_VERSION;

module.exports = {
  DISPLAY_VERSION,
  DISPLAY_LABEL,
  DATA_DIR_NAME,
};
