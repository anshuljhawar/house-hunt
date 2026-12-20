// Loaded by `npm run dev` (node --require) so `wrangler dev` can start on macOS.
//
// wrangler dev watches every file in the assets directory (./public) with chokidar, which
// calls fs.watch once per file. On macOS each of those holds an open file descriptor, and
// public/data has about 15,000 tile files. With that many descriptors open, miniflare's
// spawn of workerd fails with "spawn EBADF" and the server never starts. Wrangler has no
// setting to turn the assets watcher off, and .assetsignore would also drop the files
// from deploys.
//
// So, in dev only, files under public/data get a do-nothing watcher. Their folders are
// still watched (a few dozen descriptors), so adding or removing tiles still refreshes
// the asset list; an edit to an existing tile may need a restart of `npm run dev`.
// Everything else (worker/, the rest of public/) is watched as before.
// Production is untouched: `wrangler deploy` never loads this file.

const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const DATA_DIR = path.resolve(__dirname, "..", "public", "data") + path.sep;
const realWatch = fs.watch;

function isDataFile(target) {
  let p;
  try {
    p = path.resolve(target instanceof URL ? target.pathname : String(target));
  } catch {
    return false;
  }
  if (!p.startsWith(DATA_DIR)) return false;
  try {
    return !fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function idleWatcher() {
  const watcher = new EventEmitter();
  watcher.close = () => watcher.removeAllListeners();
  watcher.ref = () => watcher;
  watcher.unref = () => watcher;
  return watcher;
}

fs.watch = function watch(target, ...rest) {
  if (isDataFile(target)) return idleWatcher();
  return realWatch.call(this, target, ...rest);
};
