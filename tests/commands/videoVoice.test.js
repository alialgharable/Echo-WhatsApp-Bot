/**
 * Tests for .video and .voice: ordinary media is resent, View Once is refused
 * without downloading.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockVideoMessage, createMockAudioMessage, createMockImageMessage } = require('../mocks/mockSocket');

const cases = [
    { name: 'video', cmd: require('../../commands/video'), media: createMockVideoMessage, type: 'videoMessage', field: 'video' },
    { name: 'voice', cmd: require('../../commands/voice'), media: createMockAudioMessage, type: 'audioMessage', field: 'audio' },
];

const replyTo = (quoted, text) => createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });

for (const c of cases) {
    describe(`.${c.name} command`, () => {
        const original = c.cmd._deps.downloadMediaMessage;
        let downloads;
        let next;

        beforeEach(() => {
            downloads = 0;
            next = Buffer.from('media-bytes');
            c.cmd._deps.downloadMediaMessage = async () => {
                downloads++;
                if (next instanceof Error) throw next;
                return next;
            };
        });
        afterEach(() => { c.cmd._deps.downloadMediaMessage = original; });

        it('declares requiresMedia and a non-View-Once description', () => {
            assert.strictEqual(c.cmd.requiresMedia, true);
            assert.ok(!/one time/i.test(c.cmd.description));
        });

        it(`resends an ordinary ${c.name}`, async () => {
            const sock = new MockWASocket();
            const msg = replyTo(c.media(), `.${c.name}`);
            await c.cmd.run({ sock, msg });

            assert.strictEqual(downloads, 1);
            const sent = sock.getAllMessages();
            assert.strictEqual(sent.length, 1);
            assert.ok(Buffer.isBuffer(sent[0].content[c.field]));
            assert.strictEqual(sent[0].options.quoted, msg);
        });

        it(`resends a ${c.name} quoted in a disappearing-messages chat`, async () => {
            const sock = new MockWASocket();
            await c.cmd.run({ sock, msg: replyTo({ ephemeralMessage: { message: c.media() } }, `.${c.name}`) });
            assert.strictEqual(downloads, 1);
            assert.ok(Buffer.isBuffer(sock.getLastMessage().content[c.field]));
        });

        const flagged = () => { const m = c.media(); m[c.type].viewOnce = true; return m; };
        const viewOnceForms = {
            'viewOnce: true flag': flagged,
            viewOnceMessage: () => ({ viewOnceMessage: { message: c.media() } }),
            viewOnceMessageV2: () => ({ viewOnceMessageV2: { message: c.media() } }),
            viewOnceMessageV2Extension: () => ({ viewOnceMessageV2Extension: { message: c.media() } }),
            'ephemeral > viewOnceMessageV2': () => ({ ephemeralMessage: { message: { viewOnceMessageV2: { message: c.media() } } } }),
        };
        for (const [form, build] of Object.entries(viewOnceForms)) {
            it(`refuses View Once (${form}) without downloading`, async () => {
                const sock = new MockWASocket();
                await c.cmd.run({ sock, msg: replyTo(build(), `.${c.name}`) });

                assert.strictEqual(downloads, 0);
                const sent = sock.getAllMessages();
                assert.strictEqual(sent.length, 1);
                assert.strictEqual(sent[0].content[c.field], undefined);
                assert.ok(sent[0].content.text.includes('View Once'));
            });
        }

        it('rejects the wrong media type without downloading', async () => {
            const sock = new MockWASocket();
            await c.cmd.run({ sock, msg: replyTo(createMockImageMessage(), `.${c.name}`) });
            assert.strictEqual(downloads, 0);
            assert.ok(sock.getLastMessage().content.text.startsWith('❌ Reply to a'));
        });

        it('reports download failures and empty downloads, never a resend', async () => {
            for (const bad of [new Error('410'), Buffer.alloc(0)]) {
                next = bad;
                const sock = new MockWASocket();
                await c.cmd.run({ sock, msg: replyTo(c.media(), `.${c.name}`) });
                const sent = sock.getAllMessages();
                assert.strictEqual(sent.length, 1);
                assert.strictEqual(sent[0].content[c.field], undefined);
            }
        });
    });
}
