/**
 * Tests for .convert / .toaudio and services/mediaConvert.js.
 * Conversions run with the real FFmpeg and sharp when FFmpeg is installed;
 * only the WhatsApp download is stubbed.
 */

const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockAudioMessage, createMockVideoMessage, createMockImageMessage } = require('../mocks/mockSocket');
const convertCmd = require('../../commands/convert');
const toaudio = require('../../commands/toaudio');
const service = require('../../services/mediaConvert');
const { checkBinary, runToolAsync, probeMedia } = require('../../utils/ffmpeg');

const HAS_FFMPEG = checkBinary('ffmpeg').available && checkBinary('ffprobe').available;
const replyTo = (quoted, text = '.convert') => createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });
const TEMP_DIR = path.join(__dirname, '../../temp');
const tempFiles = () => (fs.existsSync(TEMP_DIR) ? fs.readdirSync(TEMP_DIR).filter(f => f.startsWith('convert_')) : []);

describe('mediaConvert service', () => {
    it('resolves formats and aliases', () => {
        assert.strictEqual(service.resolveFormat('MP3').id, 'mp3');
        assert.strictEqual(service.resolveFormat('.jpeg').id, 'jpg');
        assert.strictEqual(service.resolveFormat('ptt').id, 'voice');
        assert.strictEqual(service.resolveFormat('exe'), null);
        assert.strictEqual(service.resolveFormat(''), null);
        assert.strictEqual(service.resolveFormat('constructor'), null);
    });

    it('validates inputs against the target', () => {
        const mp3 = service.resolveFormat('mp3');
        const mp4 = service.resolveFormat('mp4');
        assert.throws(() => service.validateInput(mp3, { hasAudio: false, hasVideo: true, durationSec: 5 }), (e) => e.code === 'no_audio');
        assert.throws(() => service.validateInput(mp4, { hasAudio: true, hasVideo: false, durationSec: 5 }), (e) => e.code === 'no_video');
        assert.throws(() => service.validateInput(mp4, { hasAudio: true, hasVideo: true, durationSec: 4000 }), (e) => e.code === 'too_long');
        assert.doesNotThrow(() => service.validateInput(mp3, { hasAudio: true, hasVideo: true, durationSec: 60 }));
    });

    it('never passes user text to FFmpeg: every target uses fixed arguments', () => {
        for (const f of Object.values(service.FORMATS)) {
            if (f.args) assert.ok(f.args.every(a => typeof a === 'string'));
        }
    });
});

describe('.convert command', { skip: !HAS_FFMPEG && 'ffmpeg not installed' }, () => {
    let dir;
    const samples = {};
    const original = { ...convertCmd._deps };
    let next;

    before(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-convert-'));
        const gen = async (name, args) => {
            const p = path.join(dir, name);
            await runToolAsync('ffmpeg', ['-y', '-loglevel', 'error', ...args, p]);
            samples[name] = fs.readFileSync(p);
        };
        await gen('video.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=duration=20', '-t', '20', '-pix_fmt', 'yuv420p']);
        await gen('silent.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=5', '-t', '2', '-pix_fmt', 'yuv420p']);
        await gen('voice.ogg', ['-f', 'lavfi', '-i', 'sine=duration=3', '-c:a', 'libopus']);
        samples['image.png'] = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 0, g: 128, b: 255, alpha: 0.5 } } }).png().toBuffer();
    });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    beforeEach(() => { convertCmd._deps.downloadMediaMessage = async () => next; });
    afterEach(() => {
        Object.assign(convertCmd._deps, original);
        assert.deepStrictEqual(tempFiles(), [], 'temp files are cleaned up');
    });

    async function run(sample, quoted, target, cmd = convertCmd) {
        next = samples[sample];
        const sock = new MockWASocket();
        await cmd.run({ sock, msg: replyTo(quoted), args: target ? [target] : [] });
        return sock.getLastMessage().content;
    }

    async function probeBuffer(buf, ext) {
        const p = path.join(dir, `probe_${Math.random().toString(36).slice(2)}.${ext}`);
        fs.writeFileSync(p, buf);
        return probeMedia(p);
    }

    it('extracts MP3 audio from a video', async () => {
        const c = await run('video.mp4', createMockVideoMessage(), 'mp3');
        assert.strictEqual(c.mimetype, 'audio/mpeg');
        const p = await probeBuffer(c.audio, 'mp3');
        assert.ok(p.hasAudio && !p.hasVideo);
        assert.ok(Math.abs(p.durationSec - 20) < 1);
    });

    it('.toaudio extracts MP3, and "voice" makes a voice note', async () => {
        const c = await run('video.mp4', createMockVideoMessage(), null, toaudio);
        assert.strictEqual(c.mimetype, 'audio/mpeg');
        const v = await run('video.mp4', createMockVideoMessage(), 'voice', toaudio);
        assert.strictEqual(v.ptt, true);
        assert.strictEqual(v.mimetype, 'audio/ogg; codecs=opus');
    });

    it('converts audio to a voice note and to file formats sent as documents', async () => {
        const voice = await run('voice.ogg', createMockAudioMessage(), 'voice');
        assert.strictEqual(voice.ptt, true);
        for (const [target, ext] of [['wav', 'wav'], ['m4a', 'm4a'], ['ogg', 'ogg']]) {
            const c = await run('voice.ogg', createMockAudioMessage(), target);
            assert.ok(Buffer.isBuffer(c.document), target);
            assert.strictEqual(c.fileName, `echo-${target}.${ext}`);
        }
    });

    it('re-encodes video to MP4 and makes a GIF clip limited to 15 seconds', async () => {
        const mp4 = await run('video.mp4', createMockVideoMessage(), 'mp4');
        const p = await probeBuffer(mp4.video, 'mp4');
        assert.ok(p.hasVideo && p.hasAudio);

        const quoted = createMockVideoMessage();
        quoted.videoMessage.seconds = 20;
        const gif = await run('video.mp4', quoted, 'gif');
        assert.strictEqual(gif.gifPlayback, true);
        assert.ok(gif.caption.includes('15'));
        const g = await probeBuffer(gif.video, 'mp4');
        assert.ok(g.hasVideo && !g.hasAudio);
        assert.ok(g.durationSec <= 15.5);
    });

    it('converts images: jpg as photo, png/webp as documents', async () => {
        const jpg = await run('image.png', createMockImageMessage(), 'jpg');
        assert.strictEqual((await sharp(jpg.image).metadata()).format, 'jpeg');
        const png = await run('image.png', createMockImageMessage(), 'png');
        assert.strictEqual((await sharp(png.document).metadata()).format, 'png');
        const webp = await run('image.png', createMockImageMessage(), 'webp');
        assert.strictEqual((await sharp(webp.document).metadata()).format, 'webp');
    });

    it('rejects invalid combinations and inputs with clear messages', async () => {
        assert.ok((await run('video.mp4', createMockVideoMessage(), 'exe')).text.includes('Usage'));
        assert.ok((await run('video.mp4', createMockVideoMessage(), null)).text.includes('Usage'));
        assert.ok((await run('voice.ogg', createMockAudioMessage(), 'mp4')).text.includes('audio file'));
        assert.ok((await run('silent.mp4', createMockVideoMessage(), 'mp3')).text.includes('no audio'));
        assert.ok((await run('image.png', createMockImageMessage(), 'mp3')).text.includes('Reply to an *audio*'));
        assert.ok((await run('video.mp4', createMockVideoMessage(), 'png')).text.includes('Reply to an *image*'));
    });

    it('reports corrupted files and oversized inputs', async () => {
        next = Buffer.from('not a media file at all');
        const sock = new MockWASocket();
        await convertCmd.run({ sock, msg: replyTo(createMockVideoMessage()), args: ['mp3'] });
        assert.ok(sock.getLastMessage().content.text.includes('could not be read'));

        const big = createMockVideoMessage();
        big.videoMessage.fileLength = 200 * 1024 * 1024;
        const c = await run('video.mp4', big, 'mp3');
        assert.ok(c.text.includes('too large'));
    });

    it('refuses View Once media', async () => {
        const c = await run('video.mp4', { viewOnceMessageV2: { message: createMockVideoMessage() } }, 'mp3');
        assert.ok(c.text.includes('View Once'));
    });

    it('reports download failures', async () => {
        convertCmd._deps.downloadMediaMessage = async () => { throw new Error('expired'); };
        const sock = new MockWASocket();
        await convertCmd.run({ sock, msg: replyTo(createMockVideoMessage()), args: ['mp3'] });
        assert.ok(sock.getLastMessage().content.text.includes('Could not download'));
    });
});
