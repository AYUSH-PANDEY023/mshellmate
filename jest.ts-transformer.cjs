const ts = require("typescript");

module.exports = {
  process(sourceText, sourcePath) {
    if (/\.(ts|tsx|js|jsx|mjs)$/.test(sourcePath)) {
      let src = sourceText;
      const mocks = [];
      src = src.replace(/^jest\.mock\([\s\S]*?^\}\)\);\s*/gm, (m) => {
        mocks.push(m);
        return "";
      });
      if (mocks.length) {
        src = mocks.join("\n") + "\n" + src;
      }
      const result = ts.transpileModule(src, {
        fileName: sourcePath,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
          allowJs: true,
        },
      });
      return { code: result.outputText };
    }
    return { code: sourceText };
  },
};
