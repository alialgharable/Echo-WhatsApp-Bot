/**
 * Small JSON file store for runtime data.
 *
 * Reads fall back to the caller's default for missing or malformed files.
 * A malformed (corrupted) file is first moved aside to
 * "<name>.corrupt-<timestamp>" so the next write cannot destroy it.
 * Writes are serialized per resolved path and replace the destination by
 * renaming a temporary file from the same directory.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const pendingWrites = new Map();

/**
 * Move a corrupted file aside so it is preserved for inspection.
 * @returns {Promise<string|null>} backup path, or null when nothing was moved
 */
async function preserveCorruptFile(filePath) {
  const backupPath = `${filePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  try {
    await fs.promises.rename(filePath, backupPath);
    console.error(`JSON store: ${path.basename(filePath)} was not valid JSON; kept a copy as ${path.basename(backupPath)} and started from defaults.`);
    return backupPath;
  } catch (err) {
    // Another reader may already have moved it (ENOENT); anything else is reported.
    if (err.code !== "ENOENT") console.error(`JSON store: could not back up corrupted ${path.basename(filePath)}:`, err.code || err.message);
    return null;
  }
}

/**
 * Read and parse a JSON file. A missing or empty file returns the supplied
 * default value. Malformed JSON is preserved as a ".corrupt-<time>" backup
 * and the default is returned. Other filesystem errors are propagated.
 * @param {string} filePath
 * @param {*} defaultValue
 * @returns {Promise<*>}
 */
async function readJson(filePath, defaultValue) {
  let contents;
  try {
    contents = await fs.promises.readFile(filePath, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return defaultValue;
    throw err;
  }

  if (!contents.trim()) return defaultValue;

  try {
    return JSON.parse(contents);
  } catch (err) {
    if (err instanceof SyntaxError) {
      await preserveCorruptFile(filePath);
      return defaultValue;
    }
    throw err;
  }
}

async function writeJsonFile(filePath, value) {
  const directory = path.dirname(filePath);
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let temporaryMayExist = false;

  try {
    const contents = JSON.stringify(value, null, 2);
    if (contents === undefined) {
      throw new TypeError("Value cannot be represented as JSON");
    }

    await fs.promises.mkdir(directory, { recursive: true });
    temporaryMayExist = true;
    await fs.promises.writeFile(temporaryPath, `${contents}\n`, { encoding: "utf8", flag: "wx" });
    await fs.promises.rename(temporaryPath, filePath);
    temporaryMayExist = false;
  } catch (err) {
    if (temporaryMayExist) {
      try {
        await fs.promises.unlink(temporaryPath);
      } catch (cleanupError) {
        // Preserve the original write error; a leftover unique temp file is
        // ignored by Git and can be safely removed by the next write attempt.
        if (cleanupError.code !== "ENOENT") console.error("JSON store: failed to remove temporary file:", cleanupError);
      }
    }
    throw err;
  }
}

/**
 * Atomically write JSON. Writes to the same resolved path are queued in call
 * order, so overlapping writes cannot replace or remove one another's temp
 * files. The last successfully queued write becomes the stored value.
 * @param {string} filePath
 * @param {*} value
 * @returns {Promise<void>}
 */
function writeJson(filePath, value) {
  const resolvedPath = path.resolve(filePath);
  const previous = pendingWrites.get(resolvedPath) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => writeJsonFile(resolvedPath, value));
  pendingWrites.set(resolvedPath, current);

  current.then(
    () => { if (pendingWrites.get(resolvedPath) === current) pendingWrites.delete(resolvedPath); },
    () => { if (pendingWrites.get(resolvedPath) === current) pendingWrites.delete(resolvedPath); }
  );

  return current;
}

module.exports = { readJson, writeJson };
