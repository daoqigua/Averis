'use strict';

const path = require('path');

function resolveLatexCompileTarget(texPath) {
  const absoluteTexPath = path.resolve(texPath);
  const compileDirRaw = path.dirname(absoluteTexPath);
  return {
    texFile: path.basename(absoluteTexPath),
    compileDirRaw,
  };
}

module.exports = { resolveLatexCompileTarget };
