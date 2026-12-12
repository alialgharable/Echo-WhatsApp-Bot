/**
 * Shell/option injection regression tests for commands that run external tools.
 *
 * .song and .yt used to build a shell string from chat text and run it with
 * exec(); a crafted song name could run commands on the bot's computer.
 * They now pass an argument list (no shell) with "--" before user input.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');
const { runToolAsync, checkBinary } = require('../../utils/ffmpeg');

const ATTACKS = [
    'x" & calc & "',
    '"; rm -rf ~; echo "',
    '$(touch pwned)',
    '`touch pwned`',
    '| shutdown /s',
    '--exec calc',
    '-o C:\\Windows\\evil.exe',
    '%COMSPEC% /c calc',
];

const msgFor = (text) => createMockMessage({ message: createMockExtendedTextMessage(text) });

describe('.song argument safety', () => {
    const song = require('../../commands/song');
    const original = { ...song._deps };
    let calls;

    beforeEach(() => {
        calls = [];
        song._deps.runTool = (name, args, options, cb) => {
            calls.push({ name, args });
            // simulate yt-dlp failure so no file handling happens
            cb(new Error('stubbed'), '', 'stubbed');
        };
    });
    afterEach(() => Object.assign(song._deps, original));

    for (const attack of ATTACKS) {
        it(`passes ${JSON.stringify(attack)} as one search value, never as options or shell`, async () => {
            const sock = new MockWASocket();
            await song.run({ sock, msg: msgFor(`.song ${attack}`), args: attack.split(/\s+/) });

            assert.strictEqual(calls.length, 1);
            const { name, args } = calls[0];
            assert.strictEqual(name, 'yt-dlp');
            assert.ok(Array.isArray(args) && args.every(a => typeof a === 'string'));
            const sep = args.indexOf('--');
            assert.ok(sep > 0, 'options end with --');
            assert.deepStrictEqual(args.slice(sep + 1), [`ytsearch1:${attack.split(/\s+/).join(' ')}`]);
            assert.ok(!args.slice(0, sep).some(a => a.includes(attack)), 'user text never appears among options');
        });
    }

    it('rejects overly long queries without running yt-dlp', async () => {
        const sock = new MockWASocket();
        const long = 'a'.repeat(201);
        await song.run({ sock, msg: msgFor(`.song ${long}`), args: [long] });
        assert.strictEqual(calls.length, 0);
        assert.ok(sock.getLastMessage().content.text.includes('too long'));
    });
});

describe('.yt URL validation and argument safety', () => {
    const yt = require('../../commands/yt');
    const original = { ...yt._deps };
    let calls;

    beforeEach(() => {
        calls = [];
        yt._deps.runTool = (name, args, options, cb) => {
            calls.push({ name, args });
            cb(new Error('stubbed'), '', '');
        };
        yt._deps.search = async () => ({ videos: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'T' }] });
    });
    afterEach(() => Object.assign(yt._deps, original));

    it('accepts real YouTube links', () => {
        for (const ok of ['https://youtu.be/abc', 'https://www.youtube.com/watch?v=abc', 'http://m.youtube.com/watch?v=x', 'https://music.youtube.com/watch?v=x']) {
            assert.ok(yt._parseYouTubeUrl(ok), ok);
        }
    });

    it('rejects look-alike and injected links', () => {
        for (const bad of [
            'https://youtube.com.evil.example/watch',
            'https://evil.example/?youtube.com',
            'https://user:pw@youtube.com/watch?v=x',
            'file:///C:/youtube.com',
            'youtube.com" & calc & "',
            '--exec calc youtube.com',
            'javascript:alert(1)//youtube.com',
        ]) {
            assert.strictEqual(yt._parseYouTubeUrl(bad), null, bad);
        }
    });

    it('refuses an injected "link" without running yt-dlp', async () => {
        const sock = new MockWASocket();
        const attack = 'youtube.com" & calc & "';
        await yt.run({ sock, msg: msgFor(`.yt ${attack}`), args: attack.split(' ') });
        assert.strictEqual(calls.length, 0);
        assert.ok(sock.getLastMessage().content.text.includes('not a valid YouTube link'));
    });

    it('passes a valid link after "--" as a single argument', async () => {
        const sock = new MockWASocket();
        await yt.run({ sock, msg: msgFor('.yt https://youtu.be/abc 480'), args: ['https://youtu.be/abc', '480'] });
        assert.strictEqual(calls.length, 1);
        const { args } = calls[0];
        assert.deepStrictEqual(args.slice(args.indexOf('--') + 1), ['https://youtu.be/abc']);
        assert.ok(args.includes('bv*[height<=480]+ba/b'));
    });

    it('clamps the quality value', async () => {
        const sock = new MockWASocket();
        await yt.run({ sock, msg: msgFor('.yt cats 9999'), args: ['cats', '9999'] });
        assert.ok(calls[0].args.includes('bv*[height<=2160]+ba/b'));
    });
});

describe('runTool never uses a shell (real ffmpeg)', () => {
    const ffmpeg = checkBinary('ffmpeg');

    it('handles file names containing shell metacharacters literally', { skip: !ffmpeg.available && 'ffmpeg not installed' }, async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-inj-'));
        const marker = path.join(dir, 'pwned.txt');
        // A name that would run "echo > pwned.txt" if a shell interpreted it.
        const evilName = process.platform === 'win32'
            ? `out & echo x ^> "${marker}" & .wav`.replace(/["^]/g, '')
            : `out; echo x > ${marker}; .wav`;
        const out = path.join(dir, evilName.replace(/[<>:"/\\|?*]/g, '_'));
        try {
            await runToolAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
                '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.2', out]);
            assert.ok(fs.existsSync(out), 'output written under the literal file name');
            assert.ok(!fs.existsSync(marker), 'no shell command was executed');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('rejects non-string arguments', () => {
        const { runTool } = require('../../utils/ffmpeg');
        assert.throws(() => runTool('ffmpeg', ['-i', 5]), TypeError);
        assert.throws(() => runTool('ffmpeg', '-version'), TypeError);
    });
});
