/**
 * Regression tests for .photo: image formats and Baileys message wrappers.
 *
 * Baseline = commands/photo.js before commit 4ae28c6, which resent any
 * downloaded image as-is (no mimetype, so Baileys labelled it image/jpeg)
 * and only looked at msg.message.extendedTextMessage.contextInfo.quotedMessage.imageMessage.
 *
 * 4ae28c6 regressed HEIC/AVIF/BMP/TIFF (rejected as "corrupted"); restored since.
 * View Once is deliberately NOT restored: it stays refused without download.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const PhotoCommand = require('../../commands/photo');
const { MockWASocket } = require('../mocks/mockSocket');

const pad = (n = 32) => Buffer.alloc(n, 7);
const ftyp = (brand) => Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from(`ftyp${brand}`), pad()]);

const ACCEPTED_FORMATS = {
    jpeg: Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), pad()]),
    png: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pad()]),
    webp: Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), pad()]),
    gif: Buffer.concat([Buffer.from('GIF89a'), pad()]),
};

// Formats the pre-4ae28c6 command resent and 4ae28c6 wrongly rejected.
const REGRESSED_FORMATS = {
    heic: ftyp('heic'),
    avif: ftyp('avif'),
    bmp: Buffer.concat([Buffer.from('BM'), pad(40)]),
    tiff: Buffer.concat([Buffer.from('49492a00', 'hex'), pad()]),
};

const image = (extra = {}) => ({ imageMessage: { url: 'https://mmg.whatsapp.net/x', mimetype: 'image/jpeg', mediaKey: 'a2V5', ...extra } });

function command(quotedMessage, { wrapCommand } = {}) {
    let message = {
        extendedTextMessage: {
            text: '.photo',
            contextInfo: { quotedMessage, stanzaId: 'QUOTED1', participant: '96170123456@s.whatsapp.net' },
        },
    };
    if (wrapCommand) message = { [wrapCommand]: { message } };
    return { key: { remoteJid: '96170123456@s.whatsapp.net', id: 'CMD1', fromMe: false }, message };
}

describe('.photo regression: image formats', () => {
    const original = PhotoCommand._deps.downloadMediaMessage;
    let next;
    let downloads;

    beforeEach(() => {
        downloads = [];
        PhotoCommand._deps.downloadMediaMessage = async (m) => { downloads.push(m); return next; };
    });
    afterEach(() => { PhotoCommand._deps.downloadMediaMessage = original; });

    for (const [name, buf] of Object.entries(ACCEPTED_FORMATS)) {
        it(`resends a ${name} image unchanged`, async () => {
            next = buf;
            const sock = new MockWASocket();
            await PhotoCommand.run({ sock, msg: command(image()) });

            const sent = sock.getAllMessages();
            assert.strictEqual(sent.length, 1);
            assert.ok(sent[0].content.image.equals(buf), 'image bytes are forwarded unchanged');
        });
    }

    for (const [name, buf] of Object.entries(REGRESSED_FORMATS)) {
        it(`resends a ${name} image (regression from 4ae28c6)`, async () => {
            next = buf;
            const sock = new MockWASocket();
            await PhotoCommand.run({ sock, msg: command(image({ mimetype: `image/${name}` })) });

            const sent = sock.getAllMessages();
            assert.strictEqual(sent.length, 1);
            assert.ok(Buffer.isBuffer(sent[0].content.image), `${name} should be resent, got: ${sent[0].content.text}`);
            assert.strictEqual(sent[0].content.mimetype, undefined, 'labelled by Baileys as before');
        });
    }

    it('still rejects an empty download (old code sent an empty image)', async () => {
        next = Buffer.alloc(0);
        const sock = new MockWASocket();
        await PhotoCommand.run({ sock, msg: command(image()) });
        assert.strictEqual(sock.getLastMessage().content.image, undefined);
    });
});

describe('.photo regression: message wrappers', () => {
    const original = PhotoCommand._deps.downloadMediaMessage;
    let downloads;

    beforeEach(() => {
        downloads = [];
        PhotoCommand._deps.downloadMediaMessage = async (m) => { downloads.push(m); return ACCEPTED_FORMATS.jpeg; };
    });
    afterEach(() => { PhotoCommand._deps.downloadMediaMessage = original; });

    it('plain quoted imageMessage: downloads with the quoted message key', async () => {
        const sock = new MockWASocket();
        await PhotoCommand.run({ sock, msg: command(image()) });

        assert.strictEqual(downloads.length, 1);
        assert.strictEqual(downloads[0].key.id, 'QUOTED1');
        assert.strictEqual(downloads[0].key.participant, '96170123456@s.whatsapp.net');
        assert.ok(downloads[0].message.imageMessage);
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.image));
    });

    it('quoted image inside ephemeralMessage is resent', async () => {
        const sock = new MockWASocket();
        await PhotoCommand.run({ sock, msg: command({ ephemeralMessage: { message: image() } }) });
        assert.strictEqual(downloads.length, 1);
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.image));
    });

    it('.photo sent in a disappearing-messages chat (command wrapped in ephemeralMessage) works', async () => {
        const sock = new MockWASocket();
        await PhotoCommand.run({ sock, msg: command(image(), { wrapCommand: 'ephemeralMessage' }) });
        assert.strictEqual(downloads.length, 1);
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.image));
    });

    it('image with an explicit viewOnce: false is treated as a normal image', async () => {
        const sock = new MockWASocket();
        await PhotoCommand.run({ sock, msg: command(image({ viewOnce: false })) });
        assert.strictEqual(downloads.length, 1);
    });

    const viewOnceForms = {
        'imageMessage.viewOnce = true (the form the old command resent)': image({ viewOnce: true }),
        viewOnceMessage: { viewOnceMessage: { message: image() } },
        viewOnceMessageV2: { viewOnceMessageV2: { message: image() } },
        viewOnceMessageV2Extension: { viewOnceMessageV2Extension: { message: image() } },
        'ephemeralMessage > viewOnceMessageV2': { ephemeralMessage: { message: { viewOnceMessageV2: { message: image() } } } },
        'viewOnceMessageV2 > ephemeralMessage': { viewOnceMessageV2: { message: { ephemeralMessage: { message: image() } } } },
    };

    for (const [name, quoted] of Object.entries(viewOnceForms)) {
        it(`View Once (${name}) is refused and never downloaded`, async () => {
            const sock = new MockWASocket();
            await PhotoCommand.run({ sock, msg: command(quoted) });

            assert.strictEqual(downloads.length, 0, 'View Once media must not be downloaded');
            const sent = sock.getAllMessages();
            assert.strictEqual(sent.length, 1);
            assert.strictEqual(sent[0].content.image, undefined);
            assert.ok(sent[0].content.text.includes('View Once'));
        });
    }

    it('non-image quoted messages are rejected without download', async () => {
        for (const quoted of [{ conversation: 'hi' }, { videoMessage: { url: 'x' } }, { stickerMessage: { url: 'x' } }, { documentMessage: { url: 'x', mimetype: 'image/png' } }]) {
            const sock = new MockWASocket();
            await PhotoCommand.run({ sock, msg: command(quoted) });
            assert.ok(sock.getLastMessage().content.text.includes('Reply to an image'));
        }
        assert.strictEqual(downloads.length, 0);
    });
});
