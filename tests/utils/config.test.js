/**
 * Tests for environment loading (config.js) and owner detection.
 *
 * config.js is loaded in a child process with a controlled environment so the
 * developer's real .env values never affect (or leak into) the results.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '../..');
const CONFIG_PATH = path.join(ROOT, 'config.js');

const ENV_KEYS = ['OWNERS', 'GEMINI_API_KEY', 'REMOVE_BG_API_KEY', 'GITHUB_AUTH_TOKEN', 'FFMPEG_PATH', 'FFPROBE_PATH'];

/**
 * Load config.js in a fresh process. Variables already present in the
 * environment take precedence over .env (dotenv does not override), so setting
 * every key here (empty or not) isolates the test from the local .env.
 */
function loadConfig(env, script) {
    const childEnv = { ...process.env };
    for (const k of ENV_KEYS) childEnv[k] = '';
    Object.assign(childEnv, env);
    const code = `
        const logs = [];
        const logger = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
        const config = require(${JSON.stringify(CONFIG_PATH)});
        ${script}
    `;
    const res = spawnSync(process.execPath, ['-e', code], { env: childEnv, encoding: 'utf8', cwd: ROOT });
    assert.strictEqual(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
}

describe('config / environment loading', () => {
    it('should load without any keys and report optional features as disabled', () => {
        const out = loadConfig({}, `
            const ok = config.reportConfig(logger);
            console.log(JSON.stringify({ ok, logs, owners: config.owners, gemini: config.geminiApiKey, rbg: config.REMOVE_BG_API_KEY }));
        `);
        assert.strictEqual(out.ok, true, 'missing optional keys must not be fatal');
        assert.deepStrictEqual(out.owners, []);
        assert.strictEqual(out.gemini, null);
        assert.strictEqual(out.rbg, null);
        const text = out.logs.join('\n');
        assert.ok(text.includes('GEMINI_API_KEY is not set'));
        assert.ok(text.includes('REMOVE_BG_API_KEY is not set'));
        assert.ok(text.includes('OWNERS is empty'));
    });

    it('should never print secret values', () => {
        const out = loadConfig({
            GEMINI_API_KEY: 'AIza-SECRET-GEMINI-123',
            REMOVE_BG_API_KEY: 'SECRET-REMOVEBG-456',
            GITHUB_AUTH_TOKEN: 'ghp_SECRETTOKEN789',
            OWNERS: '96170123456',
        }, `
            const ok = config.reportConfig(logger);
            console.log(JSON.stringify({ ok, logs, gemini: config.geminiApiKey }));
        `);
        assert.strictEqual(out.ok, true);
        assert.strictEqual(out.gemini, 'AIza-SECRET-GEMINI-123');
        const text = out.logs.join('\n');
        assert.ok(text.includes('configured'));
        for (const secret of ['SECRET-GEMINI', 'SECRET-REMOVEBG', 'SECRETTOKEN', '96170123456']) {
            assert.ok(!text.includes(secret), `log output leaked ${secret}`);
        }
    });

    it('should parse multiple owners in common formats', () => {
        const out = loadConfig({ OWNERS: ' +961 70-123-456 , 447911123456@s.whatsapp.net,00201001234567,96170123456 ' }, `
            console.log(JSON.stringify({ owners: config.owners, ok: config.reportConfig(logger) }));
        `);
        assert.deepStrictEqual(out.owners, ['96170123456', '447911123456', '201001234567']);
        assert.strictEqual(out.ok, true);
    });

    it('should fail validation with a clear message for malformed owners', () => {
        const out = loadConfig({ OWNERS: '96170123456,not-a-number,123' }, `
            const ok = config.reportConfig(logger);
            console.log(JSON.stringify({ ok, logs, owners: config.owners }));
        `);
        assert.strictEqual(out.ok, false);
        assert.deepStrictEqual(out.owners, ['96170123456']);
        assert.ok(out.logs.join('\n').includes('OWNERS contains 2 invalid entries'));
    });

    it('should treat whitespace-only keys as not set', () => {
        const out = loadConfig({ GEMINI_API_KEY: '   ' }, `
            console.log(JSON.stringify({ gemini: config.geminiApiKey }));
        `);
        assert.strictEqual(out.gemini, null);
    });

    it('should not expose helper functions as enumerable config settings', () => {
        const config = require('../../config');
        assert.ok(!Object.keys(config).includes('reportConfig'));
        assert.strictEqual(typeof config.reportConfig, 'function');
    });

    it('.env.example should list exactly the variables the code reads', () => {
        const fs = require('fs');
        const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
        const keys = example.split(/\r?\n/)
            .filter(l => /^[A-Z_]+=/.test(l))
            .map(l => l.split('=')[0]);
        assert.deepStrictEqual(keys.sort(), [...ENV_KEYS].sort());
        // No values in the template
        for (const line of example.split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l))) {
            assert.match(line, /^[A-Z_]+=$/, `${line} should have an empty value`);
        }
    });

    it('.env should be ignored by git', () => {
        const probe = spawnSync('git', ['--version']);
        if (probe.error) return; // git not available: nothing to check
        for (const file of ['.env', '.env.local']) {
            const res = spawnSync('git', ['check-ignore', '-q', file], { cwd: ROOT });
            assert.strictEqual(res.status, 0, `${file} must be git-ignored`);
        }
        const example = spawnSync('git', ['check-ignore', '-q', '.env.example'], { cwd: ROOT });
        assert.strictEqual(example.status, 1, '.env.example must stay tracked');
    });
});

describe('owner detection', () => {
    const { isOwner, jidToNumber } = require('../../helper_commands/owners');
    const { MockWASocket, createMockMessage } = require('../mocks/mockSocket');

    it('should normalise JIDs to digits', () => {
        assert.strictEqual(jidToNumber('96170123456:12@s.whatsapp.net'), '96170123456');
        assert.strictEqual(jidToNumber('96170123456@s.whatsapp.net'), '96170123456');
        assert.strictEqual(jidToNumber(null), null);
    });

    it('should treat the bot account (fromMe) as owner', async () => {
        const msg = createMockMessage();
        msg.key.fromMe = true;
        assert.strictEqual(await isOwner(new MockWASocket(), msg, []), true);
    });

    it('should match a LID sender through the LID → phone mapping', async () => {
        const sock = new MockWASocket();
        sock.signalRepository.setCustomGetPN(async () => '96170123456:3@s.whatsapp.net');
        const msg = createMockMessage();
        msg.key.participant = '123456789012345@lid';
        assert.strictEqual(await isOwner(sock, msg, ['96170123456']), true);
        assert.strictEqual(await isOwner(sock, msg, ['447911123456']), false);
    });

    it('should match a phone-number JID sender without a device suffix', async () => {
        const msg = createMockMessage();
        msg.key.participant = '96170123456@s.whatsapp.net';
        assert.strictEqual(await isOwner(new MockWASocket(), msg, ['96170123456']), true);
    });

    it('should not treat unknown LIDs as owners', async () => {
        const sock = new MockWASocket();
        sock.signalRepository.setCustomGetPN(async () => null);
        const msg = createMockMessage();
        msg.key.participant = '123456789012345@lid';
        assert.strictEqual(await isOwner(sock, msg, ['96170123456']), false);
    });
});
