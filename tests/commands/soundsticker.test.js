/**
 * Tests for soundsticker command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockVideoMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');

describe('soundsticker command', () => {
    describe('command metadata', () => {
        it('should have correct name', () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            assert.strictEqual(SoundStickerCommand.name, 'soundsticker');
        });

        it('should have description', () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            assert.ok(SoundStickerCommand.description);
            assert.ok(SoundStickerCommand.description.includes('sound sticker'));
        });

        it('should require media', () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            assert.strictEqual(SoundStickerCommand.requiresMedia, true);
        });
    });

    describe('input validation', () => {
        it('should reject when no quoted message', async () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            const sock = new MockWASocket();
            const msg = createMockMessage({
                message: createMockExtendedTextMessage('.soundsticker')
            });

            await SoundStickerCommand.run({ sock, msg });

            const sentMsg = sock.getLastMessage();
            assert.ok(sentMsg);
            assert.ok(sentMsg.content.text.includes('Reply to a *video*'));
        });

        it('should reject when quoted message is image', async () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            const sock = new MockWASocket();
            const msg = createMockMessage({
                message: createMockExtendedTextMessage('.soundsticker', {
                    key: { remoteJid: '1234567890@s.whatsapp.net' },
                    message: createMockImageMessage()
                })
            });

            await SoundStickerCommand.run({ sock, msg });

            const sentMsg = sock.getLastMessage();
            assert.ok(sentMsg);
            assert.ok(sentMsg.content.text.includes('Reply to a *video*'));
        });

        it('should reject when quoted message is not video', async () => {
            const SoundStickerCommand = require('../../commands/soundsticker');
            const sock = new MockWASocket();
            const msg = createMockMessage({
                message: createMockExtendedTextMessage('.soundsticker', {
                    key: { remoteJid: '1234567890@s.whatsapp.net' },
                    message: { text: 'some text' }
                })
            });

            await SoundStickerCommand.run({ sock, msg });

            const sentMsg = sock.getLastMessage();
            assert.ok(sentMsg);
            assert.ok(sentMsg.content.text.includes('Reply to a *video*'));
        });
    });
});
