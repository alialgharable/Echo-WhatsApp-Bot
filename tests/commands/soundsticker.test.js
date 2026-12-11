/**
 * Tests for soundsticker command
 *
 * Network download, ffprobe and the wa-sound-sticker library are replaced via
 * the command's _deps, so these tests do not need FFmpeg or WhatsApp.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockVideoMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');
const { FfprobeUnavailableError, InvalidMediaError, parseProbeOutput, probeMedia } = require('../../utils/ffmpeg');
const SoundStickerCommand = require('../../commands/soundsticker');

const TEMP_DIR = path.join(__dirname, '../../temp');

function replyTo(quoted) {
    return createMockMessage({ message: createMockExtendedTextMessage('.soundsticker', quoted) });
}

function tempFiles() {
    if (!fs.existsSync(TEMP_DIR)) return [];
    return fs.readdirSync(TEMP_DIR).filter(f => f.startsWith('soundsticker_src_'));
}

function fakeLibrary(calls) {
    return {
        createSoundSticker: async (opts) => {
            calls.create = opts;
            return {
                webpBuffer: Buffer.from('webp'),
                audioBuffer: Buffer.from('ogg'),
                audioSeconds: 3,
                audioMimetype: 'audio/ogg; codecs=opus',
                isAnimated: true,
            };
        },
        buildWhatsAppStickerMeta: (meta) => meta,
        injectWhatsAppExif: (buf) => buf,
        parseWebpInfo: () => ({ isAnimated: true, width: 512, height: 512 }),
        sendSoundSticker: async (sock, jid, opts) => {
            calls.send = opts;
            return { messageId: 'sent-1' };
        },
    };
}

describe('soundsticker command', () => {
    const original = { ...SoundStickerCommand._deps };
    let calls;
    let filesBefore;

    beforeEach(() => {
        calls = { download: 0, probe: 0 };
        filesBefore = tempFiles();
        Object.assign(SoundStickerCommand._deps, {
            checkBinary: (name) => ({ available: true, command: name, source: 'path' }),
            downloadMediaMessage: async () => { calls.download++; return Buffer.from('fake-video-bytes'); },
            probeMedia: async () => {
                calls.probe++;
                return { hasAudio: true, hasVideo: true, audioStreams: 1, videoStreams: 1, durationSec: 4.2, formatName: 'mov,mp4' };
            },
            loadLibrary: async () => fakeLibrary(calls),
        });
    });

    afterEach(() => {
        Object.assign(SoundStickerCommand._deps, original);
        // Temp video must always be cleaned up
        assert.deepStrictEqual(tempFiles(), filesBefore);
    });

    describe('command metadata', () => {
        it('should have correct name, description and require media', () => {
            assert.strictEqual(SoundStickerCommand.name, 'soundsticker');
            assert.ok(SoundStickerCommand.description.includes('sound sticker'));
            assert.strictEqual(SoundStickerCommand.requiresMedia, true);
        });
    });

    describe('input validation', () => {
        it('should reject when no quoted message', async () => {
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(null) });
            assert.ok(sock.getLastMessage().content.text.includes('Reply to a *video*'));
            assert.strictEqual(calls.download, 0);
        });

        it('should reject when quoted message is image', async () => {
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockImageMessage()) });
            assert.ok(sock.getLastMessage().content.text.includes('Reply to a *video*'));
            assert.strictEqual(calls.download, 0);
        });

        it('should reject when quoted message is not video', async () => {
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo({ conversation: 'some text' }) });
            assert.ok(sock.getLastMessage().content.text.includes('Reply to a *video*'));
        });

        it('should refuse View Once videos without downloading', async () => {
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo({ viewOnceMessageV2: { message: createMockVideoMessage() } }) });
            assert.ok(sock.getLastMessage().content.text.includes('View Once'));
            assert.strictEqual(calls.download, 0);
        });
    });

    describe('processing', () => {
        it('should create and send one sound sticker for a video with audio', async () => {
            const sock = new MockWASocket();
            const msg = replyTo(createMockVideoMessage());
            await SoundStickerCommand.run({ sock, msg });

            assert.strictEqual(calls.download, 1);
            assert.strictEqual(calls.probe, 1);
            assert.strictEqual(calls.create.useVideoAudio, true);
            assert.strictEqual(calls.create.maxDurationSec, 6);
            assert.ok(calls.send, 'sendSoundSticker should be called');
            assert.strictEqual(calls.send.audioMimetype, 'audio/ogg; codecs=opus');
            assert.strictEqual(calls.send.quoted, msg);
            // No error text was sent
            assert.strictEqual(sock.getAllMessages().length, 0);
        });

        it('should handle a video quoted inside a disappearing-messages chat', async () => {
            const sock = new MockWASocket();
            const inner = createMockExtendedTextMessage('.soundsticker', createMockVideoMessage());
            await SoundStickerCommand.run({ sock, msg: createMockMessage({ message: { ephemeralMessage: { message: inner } } }) });
            assert.ok(calls.send);
        });

        it('should keep the helpful rejection for a video without audio', async () => {
            SoundStickerCommand._deps.probeMedia = async () =>
                ({ hasAudio: false, hasVideo: true, audioStreams: 0, videoStreams: 1, durationSec: 3, formatName: 'mov,mp4' });
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('This video has no audio'));
            assert.ok(text.includes('Sound stickers require a video with sound'));
            assert.strictEqual(calls.send, undefined);
        });

        it('should explain that GIFs have no sound', async () => {
            SoundStickerCommand._deps.probeMedia = async () =>
                ({ hasAudio: false, hasVideo: true, audioStreams: 0, videoStreams: 1, durationSec: 3, formatName: 'mov,mp4' });
            const quoted = createMockVideoMessage();
            quoted.videoMessage.gifPlayback = true;
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(quoted) });
            assert.ok(sock.getLastMessage().content.text.includes('GIF'));
        });

        it('should report missing FFprobe before downloading, not "no audio"', async () => {
            SoundStickerCommand._deps.checkBinary = (name) =>
                ({ available: name !== 'ffprobe', command: name, source: 'path', error: 'ENOENT' });
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('FFmpeg/FFprobe is not installed'));
            assert.ok(!text.includes('no audio'));
            assert.strictEqual(calls.download, 0);
        });

        it('should report FFprobe failing to start during probing, not "no audio"', async () => {
            SoundStickerCommand._deps.probeMedia = async () => { throw new FfprobeUnavailableError('ffprobe', 'ENOENT'); };
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('FFmpeg/FFprobe is not installed'));
            assert.ok(!text.includes('no audio'));
        });

        it('should report an invalid/corrupted video', async () => {
            SoundStickerCommand._deps.probeMedia = async () => { throw new InvalidMediaError('Invalid data found when processing input'); };
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('could not be read'));
            assert.ok(!text.includes('no audio'));
            assert.strictEqual(calls.send, undefined);
        });

        it('should reject a video longer than 6 seconds after probing', async () => {
            SoundStickerCommand._deps.probeMedia = async () =>
                ({ hasAudio: true, hasVideo: true, audioStreams: 1, videoStreams: 1, durationSec: 8.5, formatName: 'mov,mp4' });
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('too long (8.5s)'));
            assert.strictEqual(calls.send, undefined);
        });

        it('should reject a long video from its metadata without downloading', async () => {
            const quoted = createMockVideoMessage();
            quoted.videoMessage.seconds = 30;
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(quoted) });

            assert.ok(sock.getLastMessage().content.text.includes('too long'));
            assert.strictEqual(calls.download, 0);
        });

        it('should accept a clip WhatsApp reports as just over 6 seconds', async () => {
            SoundStickerCommand._deps.probeMedia = async () =>
                ({ hasAudio: true, hasVideo: true, audioStreams: 1, videoStreams: 1, durationSec: 6.05, formatName: 'mov,mp4' });
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });
            assert.ok(calls.send);
        });

        it('should report a quoted-message download failure', async () => {
            SoundStickerCommand._deps.downloadMediaMessage = async () => { throw new Error('status code 404'); };
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });

            const text = sock.getLastMessage().content.text;
            assert.ok(text.includes('Could not download'));
            assert.strictEqual(calls.probe, 0);
        });

        it('should report an empty download', async () => {
            SoundStickerCommand._deps.downloadMediaMessage = async () => Buffer.alloc(0);
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });
            assert.ok(sock.getLastMessage().content.text.includes('Could not download'));
        });

        it('should report an error, not success, when sending fails', async () => {
            SoundStickerCommand._deps.loadLibrary = async () => ({
                ...fakeLibrary(calls),
                sendSoundSticker: async () => { throw new Error('relay failed'); },
            });
            const sock = new MockWASocket();
            await SoundStickerCommand.run({ sock, msg: replyTo(createMockVideoMessage()) });
            assert.ok(sock.getLastMessage().content.text.includes('Sound sticker error'));
        });
    });
});

describe('ffprobe helpers', () => {
    it('should detect an audio stream', () => {
        const r = parseProbeOutput(JSON.stringify({
            streams: [{ codec_type: 'video' }, { codec_type: 'audio' }],
            format: { duration: '4.533000', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
        }));
        assert.strictEqual(r.hasAudio, true);
        assert.strictEqual(r.hasVideo, true);
        assert.strictEqual(r.audioStreams, 1);
        assert.strictEqual(r.durationSec, 4.533);
    });

    it('should detect a video without audio', () => {
        const r = parseProbeOutput(JSON.stringify({ streams: [{ codec_type: 'video' }], format: { duration: '2.0' } }));
        assert.strictEqual(r.hasAudio, false);
        assert.strictEqual(r.hasVideo, true);
    });

    it('should treat unparseable or stream-less output as invalid media', () => {
        assert.throws(() => parseProbeOutput('not json'), InvalidMediaError);
        assert.throws(() => parseProbeOutput(JSON.stringify({ streams: [], format: {} })), InvalidMediaError);
    });

    it('should raise FfprobeUnavailableError when the ffprobe executable does not exist', async () => {
        const saved = process.env.FFPROBE_PATH;
        process.env.FFPROBE_PATH = path.join(__dirname, 'definitely-missing', 'ffprobe.exe');
        try {
            await assert.rejects(probeMedia(__filename), FfprobeUnavailableError);
        } finally {
            if (saved === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = saved;
        }
    });
});
