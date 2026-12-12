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
