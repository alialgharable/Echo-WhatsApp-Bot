const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { readJson, writeJson } = require("../../utils/jsonStore");

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-json-store-"));

after(async () => {
  await fs.promises.rm(testRoot, { recursive: true, force: true });
});

describe("JSON store", () => {
  it("reads an existing valid JSON file", async () => {
    const file = path.join(testRoot, "valid.json");
    await fs.promises.writeFile(file, '{"enabled":true}', "utf8");
    assert.deepStrictEqual(await readJson(file, {}), { enabled: true });
  });

  it("returns the supplied default when the file is missing", async () => {
    const fallback = { groups: [] };
    assert.strictEqual(await readJson(path.join(testRoot, "missing.json"), fallback), fallback);
  });

  it("returns the supplied default for malformed JSON", async () => {
    const file = path.join(testRoot, "malformed.json");
    await fs.promises.writeFile(file, "{broken", "utf8");
    assert.deepStrictEqual(await readJson(file, { safe: true }), { safe: true });
  });

  it("preserves a corrupted file as a backup so a later write cannot destroy it", async () => {
    const dir = path.join(testRoot, "corrupt-case");
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, "groups.json");
    await fs.promises.writeFile(file, '{"group": {"welcome": tru', "utf8");
    const logs = [];
    const orig = console.error;
    console.error = (...a) => logs.push(a.join(" "));
    try {
      assert.deepStrictEqual(await readJson(file, {}), {});
    } finally {
      console.error = orig;
    }
    const backups = (await fs.promises.readdir(dir)).filter(n => n.startsWith("groups.json.corrupt-"));
    assert.strictEqual(backups.length, 1);
    assert.strictEqual(await fs.promises.readFile(path.join(dir, backups[0]), "utf8"), '{"group": {"welcome": tru');
    // a write afterwards does not touch the backup
    await writeJson(file, { fresh: true });
    assert.strictEqual(await fs.promises.readFile(path.join(dir, backups[0]), "utf8"), '{"group": {"welcome": tru');
    // the log names files only, never full paths
    assert.ok(logs.some(l => l.includes("groups.json.corrupt-")));
    assert.ok(logs.every(l => !l.includes(dir)));
  });

  it("treats an empty file as missing without making a backup", async () => {
    const dir = path.join(testRoot, "empty-case");
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, "afk.json");
    await fs.promises.writeFile(file, "  \n", "utf8");
    assert.deepStrictEqual(await readJson(file, { d: 1 }), { d: 1 });
    assert.deepStrictEqual(await fs.promises.readdir(dir), ["afk.json"]);
  });

  it("ignores .corrupt backups in git", () => {
    const { spawnSync } = require("child_process");
    if (spawnSync("git", ["--version"]).error) return;
    const res = spawnSync("git", ["check-ignore", "-q", "data/groups.json.corrupt-2026-01-01T00-00-00-000Z"], { cwd: path.join(__dirname, "../..") });
    assert.strictEqual(res.status, 0);
  });

  it("creates missing parent directories when writing", async () => {
    const file = path.join(testRoot, "new", "nested", "state.json");
    await writeJson(file, { ready: true });
    assert.deepStrictEqual(JSON.parse(await fs.promises.readFile(file, "utf8")), { ready: true });
  });

  it("writes valid JSON by atomic replacement", async () => {
    const file = path.join(testRoot, "atomic.json");
    await fs.promises.writeFile(file, '{"old":true}', "utf8");
    await writeJson(file, { next: true });
    assert.deepStrictEqual(JSON.parse(await fs.promises.readFile(file, "utf8")), { next: true });
  });

  it("rejects failed writes instead of reporting success", async () => {
    const blocker = path.join(testRoot, "not-a-directory");
    await fs.promises.writeFile(blocker, "file", "utf8");
    await assert.rejects(writeJson(path.join(blocker, "state.json"), { value: 1 }));
  });

  it("serializes concurrent writes to the same file in call order", async () => {
    const file = path.join(testRoot, "concurrent", "state.json");
    await Promise.all(Array.from({ length: 30 }, (_, index) =>
      writeJson(file, { sequence: index, payload: "x".repeat(1000) })
    ));
    assert.deepStrictEqual(await readJson(file, null), { sequence: 29, payload: "x".repeat(1000) });
  });

  it("leaves no temporary write files after successful writes", async () => {
    const directory = path.join(testRoot, "no-temp");
    const file = path.join(directory, "state.json");
    await writeJson(file, { clean: true });
    const files = await fs.promises.readdir(directory);
    assert.deepStrictEqual(files, ["state.json"]);
  });
});
