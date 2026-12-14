import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import ts from "typescript";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const catalog = JSON.parse(read("src/lib/messages.json"));
const slots = text => (text.match(/\{\d+\}/g) ?? []).sort();
for (const [source, values] of Object.entries(catalog)) {
  assert.equal(values.length, 3, source);
  for (const value of values) {
    assert.ok(value.trim(), source);
    assert.deepEqual(slots(value), slots(source), source);
  }
}
const check = text => assert.ok(Object.hasOwn(catalog, text), "Missing translation for " + text);
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const files = ts.parseJsonConfigFileContent(config.config, ts.sys, ".").fileNames;
for (const file of files) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") {
      const [key, ...params] = node.arguments;
      if (key && ts.isStringLiteral(key)) {
        check(key.text);
        assert.equal(params.length, new Set(slots(key.text)).size, key.text);
      }
    }
    if (ts.isJsxText(node) && /[一-龥]/.test(node.text)) {
      assert.fail("Untranslated JSX in " + file + " · " + node.text.trim());
    }
    if (ts.isStringLiteral(node) && /[一-龥]/.test(node.text) &&
        /(?:scene\/presets|lib\/types)\.ts$/.test(file)) check(node.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
}
const labels = read("src-tauri/src/lib.rs").split("fn ui_labels(")[1].split("let column")[0];
for (const [, key] of labels.matchAll(/"([^"]+)"/g)) check(key);
console.log("Language catalog OK · " + Object.keys(catalog).length + " messages");
