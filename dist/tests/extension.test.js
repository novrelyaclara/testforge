"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// tests/extension.test.ts
var import_strict = __toESM(require("node:assert/strict"));
var fs = __toESM(require("node:fs"));
var path = __toESM(require("node:path"));
var import_node_test = require("node:test");
var REPO = path.resolve(__dirname, "..", "..");
var read = (file) => fs.readFileSync(path.join(REPO, file), "utf8");
var manifest = JSON.parse(read("package.json"));
var extension = read("src/extension.ts");
var registered = new Set([...extension.matchAll(/command\('(\w+)'/g)].map((m) => m[1]));
(0, import_node_test.test)("every contributed command is implemented", () => {
  for (const { command } of manifest.contributes.commands) import_strict.default.ok(registered.has(command.replace("testforge.", "")), command);
});
(0, import_node_test.test)("every webview button triggers an allowed, implemented command", () => {
  const allowed = new Set([...read("src/ui/webview.ts").matchAll(/'(\w+)'/g)].map((m) => m[1]));
  const used = [...read("media/main.js").matchAll(/run\('(\w+)'/g)].map((m) => m[1]);
  import_strict.default.ok(used.length > 10);
  for (const command of used) import_strict.default.ok(allowed.has(command) && registered.has(command), command);
});
(0, import_node_test.test)("every setting the code reads has a default in the manifest", () => {
  const properties = manifest.contributes.configuration.properties;
  const used = [...read("src/utils/configuration.ts").matchAll(/get(?:<\w+>)?\('(\w+)'\)/g)].map((m) => m[1]);
  import_strict.default.equal(used.length, Object.keys(properties).length);
  for (const key of used) import_strict.default.notEqual(properties[`testforge.${key}`]?.default, void 0, key);
});
(0, import_node_test.test)("files named in the manifest exist, and the views use no inline code", () => {
  for (const file of [manifest.icon, manifest.contributes.viewsContainers.activitybar[0].icon, "LICENSE", "CHANGELOG.md"]) {
    import_strict.default.ok(fs.existsSync(path.join(REPO, file)), file);
  }
  import_strict.default.doesNotMatch(read("media/main.js"), /innerHTML|outerHTML|insertAdjacentHTML|eval\(/);
});
//# sourceMappingURL=extension.test.js.map
