/**
 * Tests for .sticker (image path now uses sharp instead of the broken Jimp v0 API).
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const sharp = require('sharp');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../mocks/mockSocket');
const sticker = require('../../commands/sticker');

const replyTo = (quoted) => createMockMessage({ message: createMockExtendedTextMessage('.sticker', quoted) });

async function sampleImage(format, width = 800, height = 400) {
    const img = sharp({ create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } } });
    return img[format]().toBuffer();
}

describe('.sticker image conversion', () => {
    const original = sticker._deps.downloadMediaMessage;
    let next;

    beforeEach(() => { sticker._deps.downloadMediaMessage = async () => next; });
    afterEach(() => { sticker._deps.downloadMediaMessage = original; });

    for (const format of ['jpeg', 'png', 'webp']) {
        it(`converts a ${format} image to a 512x512 WebP sticker`, async () => {
            next = await sampleImage(format);
            const sock = new MockWASocket();
            await sticker.run({ sock, msg: replyTo(createMockImageMessage()) });

            const sent = sock.getLastMessage().content;
            assert.ok(Buffer.isBuffer(sent.sticker), JSON.stringify(sent.text));
            const meta = await sharp(sent.sticker).metadata();
            assert.strictEqual(meta.format, 'webp');
            assert.strictEqual(meta.width, 512);
            assert.strictEqual(meta.height, 512);
            assert.strictEqual(meta.hasAlpha, true, 'transparent padding keeps the aspect ratio');
        });
    }

    it('reports undecodable images clearly, without remove.bg or stack traces', async () => {
        next = Buffer.from('definitely not an image');
        const config = require('../../config');
        const saved = config.REMOVE_BG_API_KEY;
        const sock = new MockWASocket();
        try {
            // The command captured REMOVE_BG_API_KEY at load; tests run without a key.
            await sticker.run({ sock, msg: replyTo(createMockImageMessage()) });
        } finally {
            config.REMOVE_BG_API_KEY = saved;
        }
        const text = sock.getLastMessage().content.text;
        assert.ok(text.startsWith('❌'));
        assert.ok(!/Error:|at .*\(/.test(text), text);
    });

    it('rejects a non-media reply', async () => {
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo({ conversation: 'hi' }) });
        assert.ok(sock.getLastMessage().content.text.includes('Reply to an *image or video*'));
    });
});

describe('.sticker improvements', () => {
    const { checkBinary, runToolAsync } = require('../../utils/ffmpeg');
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const original = { ...sticker._deps };
    let next;
    let lib;

    beforeEach(async () => {
        lib = await import('wa-sound-sticker');
        sticker._deps.downloadMediaMessage = async () => next;
    });
    afterEach(() => Object.assign(sticker._deps, original));

    it('parses options: crop, nobg, pack and author', () => {
        assert.deepStrictEqual(
            { ...sticker._parseOptions(['crop', 'My', 'Pack', '|', 'Ali']) },
            { crop: true, nobg: false, packName: 'My Pack', publisher: 'Ali' }
        );
        const d = sticker._parseOptions([]);
        assert.strictEqual(d.crop, false);
        assert.ok(d.packName.length > 0 && d.publisher.length > 0);
        assert.strictEqual(sticker._parseOptions(['x'.repeat(200)]).packName.length, 60);
    });

    it('embeds pack name and author metadata', async () => {
        next = await sampleImage('png');
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: ['Echo', 'Fans', '|', 'Ali'] });
        const meta = lib.extractWhatsAppExifMeta(sock.getLastMessage().content.sticker);
        assert.strictEqual(meta['sticker-pack-name'], 'Echo Fans');
        assert.strictEqual(meta['sticker-pack-publisher'], 'Ali');
    });

    it('keeps static stickers under the WhatsApp size limit even for detailed images', async () => {
        // random noise compresses badly: forces the quality ladder
        const noise = Buffer.alloc(1600 * 1600 * 3);
        for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
        next = await sharp(noise, { raw: { width: 1600, height: 1600, channels: 3 } }).png().toBuffer();
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: [] });
        const out = sock.getLastMessage().content.sticker;
        assert.ok(out.length <= sticker.MAX_STATIC_BYTES + 1024, `${out.length} bytes`);
    });

    it('crop fills the whole square (no transparent padding)', async () => {
        next = await sampleImage('jpeg', 900, 300);
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: ['crop'] });
        const { data, info } = await sharp(sock.getLastMessage().content.sticker).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        assert.strictEqual(info.width, 512);
        assert.strictEqual(data[3], 255, 'top-left pixel is opaque');
    });

    it('accepts image documents and keeps GIF animation', async () => {
        // three different frames (identical frames would be merged by the GIF encoder)
        const frames = Buffer.alloc(100 * 100 * 3 * 4);
        for (let i = 0; i < frames.length; i += 4) { frames[i] = Math.floor(i / (100 * 100 * 4)) * 100; frames[i + 3] = 255; }
        next = await sharp(frames, { raw: { width: 100, height: 300, channels: 4, pageHeight: 100 } }).gif().toBuffer();
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo({ documentMessage: { url: 'u', mimetype: 'image/gif', fileName: 'a.gif' } }), args: [] });
        const out = sock.getLastMessage().content.sticker;
        const meta = await sharp(out, { animated: true }).metadata();
        assert.strictEqual(meta.pages, 3);
        assert.ok(out.length <= sticker.MAX_ANIMATED_BYTES);
    });

    it('turns a video into an animated sticker that keeps its aspect ratio', { skip: !checkBinary('ffmpeg').available && 'ffmpeg not installed' }, async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-stk-'));
        try {
            const p = path.join(dir, 'v.mp4');
            await runToolAsync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=10', '-t', '8', '-pix_fmt', 'yuv420p', p]);
            next = fs.readFileSync(p);
            const sock = new MockWASocket();
            await sticker.run({ sock, msg: replyTo({ videoMessage: { url: 'u', mimetype: 'video/mp4' } }), args: [] });
            const out = sock.getLastMessage().content.sticker;
            assert.ok(Buffer.isBuffer(out), sock.getLastMessage().content.text);
            const meta = await sharp(out, { animated: true }).metadata();
            assert.strictEqual(meta.width, 512);
            assert.ok(meta.pages > 1 && meta.pages <= 90, `${meta.pages} frames (6 s max)`);
            assert.ok(out.length <= sticker.MAX_ANIMATED_BYTES);
            // 16:9 video padded, not stretched: the first frame's top row is transparent
            const { data } = await sharp(out, { page: 0 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
            assert.strictEqual(data[3], 0, 'top-left pixel is transparent padding');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('nobg requires REMOVE_BG_API_KEY and uses remove.bg when configured', async () => {
        const config = require('../../config');
        const saved = config.REMOVE_BG_API_KEY;
        try {
            config.REMOVE_BG_API_KEY = null;
            next = await sampleImage('png');
            const sock = new MockWASocket();
            await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: ['nobg'] });
            assert.ok(sock.getLastMessage().content.text.includes('REMOVE_BG_API_KEY'));

            config.REMOVE_BG_API_KEY = 'test';
            let called = 0;
            sticker._deps.removeBackground = async (buf) => { called++; return buf; };
            await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: ['nobg'] });
            assert.strictEqual(called, 1);
            assert.ok(Buffer.isBuffer(sock.getLastMessage().content.sticker));

            sticker._deps.removeBackground = async () => { throw new Error('402 credits'); };
            await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: ['nobg'] });
            assert.ok(sock.getLastMessage().content.text.includes('Background removal failed'));
        } finally {
            config.REMOVE_BG_API_KEY = saved;
        }
    });

    it('still sends the sticker when metadata cannot be added', async () => {
        sticker._deps.loadStickerLib = async () => { throw new Error('module missing'); };
        next = await sampleImage('png');
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo(createMockImageMessage()), args: [] });
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.sticker));
    });

    it('rejects oversized inputs before downloading', async () => {
        let downloaded = 0;
        sticker._deps.downloadMediaMessage = async () => { downloaded++; return next; };
        const quoted = createMockImageMessage();
        quoted.imageMessage.fileLength = 100 * 1024 * 1024;
        const sock = new MockWASocket();
        await sticker.run({ sock, msg: replyTo(quoted), args: [] });
        assert.ok(sock.getLastMessage().content.text.includes('too large'));
        assert.strictEqual(downloaded, 0);
    });
});
