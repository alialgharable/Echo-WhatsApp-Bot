/**
 * Central View Once guard in handleMessage: no requiresMedia command may
 * download, convert or resend View Once media. Uses the real handler and
 * real commands, with downloads stubbed so nothing touches the network.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage, createMockVideoMessage } = require('../mocks/mockSocket');
const handleMessage = require('../../handlers/handleMessage');
const mediaMode = require('../../helper_commands/mediaMode');

const sticker = require('../../commands/sticker');
const photo = require('../../commands/photo');

function command(text, quoted) {
    const msg = createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });
    msg.messageTimestamp = undefined; // skip the message store
    return msg;
}

describe('central View Once guard', () => {
    const originals = { sticker: sticker._deps.downloadMediaMessage, photo: photo._deps.downloadMediaMessage };
    let downloads;

    beforeEach(() => {
        downloads = 0;
        const fake = async () => { downloads++; return Buffer.from('x'); };
        sticker._deps.downloadMediaMessage = fake;
        photo._deps.downloadMediaMessage = fake;
    });
    afterEach(() => {
        sticker._deps.downloadMediaMessage = originals.sticker;
        photo._deps.downloadMediaMessage = originals.photo;
    });

    const viewOnceImage = () => { const m = createMockImageMessage(); m.imageMessage.viewOnce = true; return m; };
    const forms = {
        'viewOnce flag': viewOnceImage,
        viewOnceMessageV2: () => ({ viewOnceMessageV2: { message: createMockImageMessage() } }),
        'viewOnceMessage video': () => ({ viewOnceMessage: { message: createMockVideoMessage() } }),
    };

    for (const cmd of ['.sticker', '.photo', '.blur', '.grayscale', '.stickerbg', '.pdf', '.background', '.soundsticker', '.video']) {
        for (const [form, build] of Object.entries(forms)) {
            it(`${cmd} refuses View Once media (${form})`, async (t) => {
                if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
                const sock = new MockWASocket();
                await handleMessage(sock, command(cmd, build()));

                assert.strictEqual(downloads, 0);
                const sent = sock.getAllMessages();
                assert.strictEqual(sent.length, 1);
                assert.ok(sent[0].content.text.includes('View Once'), sent[0].content.text);
            });
        }
    }

    it('lets ordinary media through to the command', async (t) => {
        if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
        const sock = new MockWASocket();
        await handleMessage(sock, command('.photo', createMockImageMessage()));
        assert.strictEqual(downloads, 1);
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.image));
    });

    it('does not block text commands that quote View Once media', async () => {
        const sock = new MockWASocket();
        await handleMessage(sock, command('.ping', viewOnceImage()));
        assert.ok(!sock.getAllMessages().some(m => m.content.text?.includes('View Once')));
    });
});
