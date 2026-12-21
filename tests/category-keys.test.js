// A key written twice in one object literal silently keeps only the last value: the Cafe
// category had two `exclude`s, and the first (internet cafes, caterers) did nothing.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Every object literal's keys, with strings, regexes-in-strings and comments blanked out.
function duplicateKeys(src) {
  const code = src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
  const stack = [], dupes = [];
  let line = 1;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === "\n") line++;
    else if (ch === "{" || ch === "[" || ch === "(") stack.push({ ch, keys: new Set() });
    else if (ch === "}" || ch === "]" || ch === ")") stack.pop();
    else if (stack.length && stack[stack.length - 1].ch === "{" && /[A-Za-z_$]/.test(ch) && /[{,\s]/.test(code[i - 1])) {
      const m = /^([A-Za-z_$][\w$]*)\s*:(?!:)/.exec(code.slice(i, i + 60));
      const prev = code.slice(0, i).trimEnd().slice(-1);
      if (m && (prev === "{" || prev === ",")) {
        const keys = stack[stack.length - 1].keys;
        if (keys.has(m[1])) dupes.push(`${m[1]} (line ${line})`);
        keys.add(m[1]);
        i += m[1].length - 1;
      }
    }
  }
  return dupes;
}

test("no object in the category and place code has a key twice", () => {
  assert.deepStrictEqual(duplicateKeys('const a = { x: 1, y: { x: 2 }, z: "x: 3" }'), []);
  assert.deepStrictEqual(duplicateKeys("const a = { x: 1,\n  x: 2 }"), ["x (line 2)"]);
  for (const f of ["categories.js", "places.js"])
    assert.deepStrictEqual(duplicateKeys(fs.readFileSync(path.join(__dirname, "../public", f), "utf8")), [], f);
});
