/**
 * Tests for .qr
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const sharp = require('sharp');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');
const qr = require('../../commands/qr');

const msgFor = (text, quoted) => createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });

describe('.qr command', () => {
    it('makes a 512px PNG QR code from text', async () => {
        const sock = new MockWASocket();
        await qr.run({ sock, msg: msgFor('.qr https://example.com'), args: ['https://example.com'] });
        const c = sock.getLastMessage().content;
        const meta = await sharp(c.image).metadata();
        assert.strictEqual(meta.format, 'png');
        assert.strictEqual(meta.width, 512);
        assert.ok(c.caption.includes('https://example.com'));
    });

    it('uses the text of a replied message when no text is given', async () => {
        const sock = new MockWASocket();
        await qr.run({ sock, msg: msgFor('.qr', { conversation: 'replied text' }), args: [] });
        const c = sock.getLastMessage().content;
        assert.ok(Buffer.isBuffer(c.image));
        assert.ok(c.caption.includes('replied text'));
    });

    it('shows usage when there is no text', async () => {
        const sock = new MockWASocket();
        await qr.run({ sock, msg: msgFor('.qr'), args: [] });
        assert.ok(sock.getLastMessage().content.text.includes('Usage'));
    });

    it('picks error correction by length and rejects text that cannot fit', async () => {
        assert.strictEqual(qr._pickErrorCorrection('short'), 'H');
        assert.strictEqual(qr._pickErrorCorrection('a'.repeat(2000)), 'M');
        assert.strictEqual(qr._pickErrorCorrection('a'.repeat(3000)), null);
        // multibyte characters count in bytes
        assert.strictEqual(qr._pickErrorCorrection('é'.repeat(1200)), null);

        const sock = new MockWASocket();
        const long = 'a'.repeat(3000);
        await qr.run({ sock, msg: msgFor(`.qr ${long}`), args: [long] });
        assert.ok(sock.getLastMessage().content.text.includes('too long'));
    });

    it('generates the longest allowed text and keeps the caption short', async () => {
        const sock = new MockWASocket();
        const text = 'b'.repeat(2331);
        await qr.run({ sock, msg: msgFor(`.qr ${text}`), args: [text] });
        const c = sock.getLastMessage().content;
        assert.ok(Buffer.isBuffer(c.image));
        assert.ok(c.caption.length < 260);
    });
});
