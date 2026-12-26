// parse — 当前账号标识（运行记录/用量按账号隔离的依据）
// 登录后为 username（小写），未登录为 ''
let owner = '';

function setOwner(v) {
  owner = String(v || '').toLowerCase();
}

function getOwner() {
  return owner;
}

module.exports = { setOwner, getOwner };
