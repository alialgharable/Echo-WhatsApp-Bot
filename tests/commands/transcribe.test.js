/**
 * Tests for .transcribe and services/transcription.js.
 * WhatsApp downloads, ffprobe and Gemini are stubbed; FFmpeg normalisation is
 * exercised for real when FFmpeg is installed.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockAudioMessage, createMockVideoMessage, createMockImageMessage } = require('../mocks/mockSocket');
const config = require('../../config');
const transcribe = require('../../commands/transcribe');
const service = require('../../services/transcription');
const { checkBinary, runToolAsync, InvalidMediaError, FfprobeUnavailableError } = require('../../utils/ffmpeg');

const replyTo = (quoted) => createMockMessage({ message: createMockExtendedTextMessage('.transcribe', quoted) });
const lastText = (sock) => sock.getLastMessage().content.text;
const TEMP_DIR = path.join(__dirname, '../../temp');
const tempFiles = () => (fs.existsSync(TEMP_DIR) ? fs.readdirSync(TEMP_DIR).filter(f => f.startsWith('transcribe_')) : []);

describe('.transcribe command', () => {
    const original = { ...transcribe._deps };
    const savedKey = config.geminiApiKey;
    let calls;
    let time;

    beforeEach(() => {
        calls = { download: 0, transcribe: 0 };
        time = 1_000_000;
        config.geminiApiKey = 'test-key';
        transcribe._resetCooldowns();
        Object.assign(transcribe._deps, {
            now: () => time,
            checkBinary: () => ({ available: true }),
            downloadMediaMessage: async () => { calls.download++; return Buffer.from('audio-bytes'); },
            probeMedia: async () => ({ hasAudio: true, hasVideo: false, durationSec: 12.4 }),
            transcribeFile: async (inputPath, ws, opts) => {
                calls.transcribe++;
                calls.opts = opts;
                return { text: 'Hello from the voice note.', noSpeech: false };
            },
        });
    });

    afterEach(() => {
        Object.assign(transcribe._deps, original);
        config.geminiApiKey = savedKey;
        assert.deepStrictEqual(tempFiles(), [], 'temp files are cleaned up');
    });

    it('declares requiresMedia', () => {
        assert.strictEqual(transcribe.requiresMedia, true);
    });

    it('transcribes a voice note', async () => {
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.strictEqual(calls.transcribe, 1);
        assert.strictEqual(calls.opts.apiKey, 'test-key');
        const text = lastText(sock);
        assert.ok(text.includes('Transcript'));
        assert.ok(text.includes('Hello from the voice note.'));
        assert.ok(text.includes('12s'));
    });

    it('accepts videos and audio documents', async () => {
        for (const quoted of [createMockVideoMessage(), { documentMessage: { url: 'u', mimetype: 'audio/mpeg', fileName: 'a.mp3' } }]) {
            transcribe._resetCooldowns();
            const sock = new MockWASocket();
            await transcribe.run({ sock, msg: replyTo(quoted) });
            assert.ok(lastText(sock).includes('Transcript'));
        }
        assert.strictEqual(calls.transcribe, 2);
    });

    it('rejects missing or unsupported replies without downloading', async () => {
        for (const quoted of [null, createMockImageMessage(), { conversation: 'hi' }]) {
            const sock = new MockWASocket();
            await transcribe.run({ sock, msg: replyTo(quoted) });
            assert.ok(lastText(sock).includes('Reply to a *voice note*'));
        }
        assert.strictEqual(calls.download, 0);
    });

    it('refuses View Once audio without downloading', async () => {
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo({ viewOnceMessageV2: { message: createMockAudioMessage() } }) });
        assert.ok(lastText(sock).includes('View Once'));
        assert.strictEqual(calls.download, 0);
    });

    it('explains a missing GEMINI_API_KEY without downloading', async () => {
        config.geminiApiKey = null;
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('GEMINI_API_KEY'));
        assert.strictEqual(calls.download, 0);
    });

    it('rejects recordings over 10 minutes from metadata, before downloading', async () => {
        const quoted = createMockAudioMessage();
        quoted.audioMessage.seconds = 3600;
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(quoted) });
        assert.ok(lastText(sock).includes('too long'));
        assert.strictEqual(calls.download, 0);
    });

    it('rejects oversized files before downloading', async () => {
        const quoted = createMockAudioMessage();
        quoted.audioMessage.fileLength = 80 * 1024 * 1024;
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(quoted) });
        assert.ok(lastText(sock).includes('too large'));
        assert.strictEqual(calls.download, 0);
    });

    it('rejects recordings whose real duration is too long', async () => {
        transcribe._deps.probeMedia = async () => ({ hasAudio: true, hasVideo: false, durationSec: 900 });
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('too long'));
        assert.strictEqual(calls.transcribe, 0);
    });

    it('handles files with no audio, unreadable files and missing ffprobe', async () => {
        const cases = [
            [async () => ({ hasAudio: false, hasVideo: true, durationSec: 3 }), 'no audio'],
            [async () => { throw new InvalidMediaError('bad'); }, 'could not be read'],
            [async () => { throw new FfprobeUnavailableError('ffprobe', 'ENOENT'); }, 'FFprobe'],
        ];
        for (const [probe, expected] of cases) {
            transcribe._resetCooldowns();
            transcribe._deps.probeMedia = probe;
            const sock = new MockWASocket();
            await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
            assert.ok(lastText(sock).includes(expected), lastText(sock));
        }
        assert.strictEqual(calls.transcribe, 0);
    });

    it('reports when FFmpeg is not installed', async () => {
        transcribe._deps.checkBinary = () => ({ available: false });
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('FFmpeg'));
        assert.strictEqual(calls.download, 0);
    });

    it('reports "no speech" clearly', async () => {
        transcribe._deps.transcribeFile = async () => ({ text: '', noSpeech: true });
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('No speech'));
    });

    it('maps API failures to friendly messages', async () => {
        const cases = [
            [Object.assign(new Error('quota'), { status: 429 }), 'too many requests'],
            [Object.assign(new Error('down'), { status: 503 }), 'unavailable'],
            [new Error('Request timed out'), 'timed out'],
            [new Error('socket hang up'), 'Transcription failed'],
        ];
        for (const [cause, expected] of cases) {
            transcribe._resetCooldowns();
            transcribe._deps.transcribeFile = async () => { throw new service.TranscriptionError('api_error', cause.message, cause); };
            const sock = new MockWASocket();
            await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
            assert.ok(lastText(sock).includes(expected), lastText(sock));
            assert.ok(!lastText(sock).includes(cause.message) || expected === 'timed out');
        }
    });

    it('reports download failures and allows an immediate retry', async () => {
        transcribe._deps.downloadMediaMessage = async () => { throw new Error('410 gone'); };
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('Could not download'));

        transcribe._deps.downloadMediaMessage = async () => Buffer.from('ok');
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('Transcript'));
    });

    it('rate-limits each user for 15 seconds', async () => {
        const sock = new MockWASocket();
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.ok(lastText(sock).includes('Please wait'));
        assert.strictEqual(calls.transcribe, 1);

        time += 16_000;
        await transcribe.run({ sock, msg: replyTo(createMockAudioMessage()) });
        assert.strictEqual(calls.transcribe, 2);
    });
});

describe('transcription service', () => {
    function fakeClient(behaviour) {
        const seen = {};
        return {
            seen,
            getGenerativeModel(params, requestOptions) {
                seen.model = params.model;
                seen.modelTimeout = requestOptions?.timeout;
                return {
                    async generateContent(parts, options) {
                        seen.parts = parts;
                        seen.timeout = options?.timeout;
                        return behaviour();
                    },
                };
            },
        };
    }

    it('sends Ogg audio inline with a transcription prompt and a timeout', async () => {
        const client = fakeClient(() => ({ response: { text: () => '  Hi there.  ' } }));
        const r = await service.transcribeWithGemini(Buffer.from('ogg'), { client });
        assert.deepStrictEqual(r, { text: 'Hi there.', noSpeech: false });
        assert.strictEqual(client.seen.parts[0].inlineData.mimeType, 'audio/ogg');
        assert.strictEqual(client.seen.parts[0].inlineData.data, Buffer.from('ogg').toString('base64'));
        assert.ok(/transcribe/i.test(client.seen.parts[1].text));
        assert.ok(client.seen.timeout > 0);
        assert.strictEqual(client.seen.model, service.DEFAULT_MODEL);
    });

    it('detects the no-speech marker and empty responses', async () => {
        for (const reply of [service.NO_SPEECH, '', '  ']) {
            const r = await service.transcribeWithGemini(Buffer.from('x'), { client: fakeClient(() => ({ response: { text: () => reply } })) });
            assert.deepStrictEqual(r, { text: '', noSpeech: true });
        }
    });

    it('wraps API errors and blocked responses', async () => {
        await assert.rejects(
            service.transcribeWithGemini(Buffer.from('x'), { client: fakeClient(() => { throw Object.assign(new Error('boom'), { status: 500 }); }) }),
            (e) => e instanceof service.TranscriptionError && e.code === 'api_error' && e.cause.status === 500
        );
        await assert.rejects(
            service.transcribeWithGemini(Buffer.from('x'), { client: fakeClient(() => ({ response: { text: () => { throw new Error('blocked'); } } })) }),
            (e) => e.code === 'blocked'
        );
    });

    it('requires an API key', async () => {
        await assert.rejects(service.transcribeWithGemini(Buffer.from('x'), {}), (e) => e.code === 'not_configured');
    });

    it('normalises audio to mono 16 kHz Ogg Opus (real FFmpeg)', { skip: !checkBinary('ffmpeg').available && 'ffmpeg not installed' }, async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-stt-'));
        try {
            const input = path.join(dir, 'in.mp4');
            await runToolAsync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=5',
                '-f', 'lavfi', '-i', 'sine=duration=2', '-t', '2', '-pix_fmt', 'yuv420p', input]);
            const out = path.join(dir, 'speech.ogg');
            await service.prepareSpeechAudio(input, out);
            const { probeMedia } = require('../../utils/ffmpeg');
            const probe = await probeMedia(out);
            assert.strictEqual(probe.hasAudio, true);
            assert.strictEqual(probe.hasVideo, false);
            assert.ok(probe.durationSec > 1.5 && probe.durationSec < 2.5);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
