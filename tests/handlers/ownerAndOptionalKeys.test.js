/**
 * Handler-level checks: owner-only media mode toggles, and optional
 * integrations that must degrade gracefully when their API key is missing.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');
const handleMessage = require('../../handlers/handleMessage');
const mediaMode = require('../../helper_commands/mediaMode');
const config = require('../../config');

function textMessage(text, participant = '5555555555@s.whatsapp.net') {
    const msg = createMockMessage({ message: createMockExtendedTextMessage(text) });
    msg.key.participant = participant;
    msg.key.remoteJid = participant;
    msg.messageTimestamp = undefined; // skip the message store
    return msg;
}

describe('owner-only media mode commands (real handler)', () => {
    for (const cmd of ['.mediaoff', '.mediaon']) {
        it(`${cmd} should be refused for non-owners without touching the saved state`, async () => {
            const before = mediaMode.isMediaEnabled();
            const sock = new MockWASocket();
            await handleMessage(sock, textMessage(cmd));

            assert.ok(sock.getLastMessage().content.text.includes('owner-only'));
            assert.strictEqual(mediaMode.isMediaEnabled(), before);
        });
    }
});

describe('optional API keys', () => {
    it('.askecho should explain that GEMINI_API_KEY is missing instead of calling the API', async (t) => {
        const saved = config.geminiApiKey;
        config.geminiApiKey = null;
        t.after(() => { config.geminiApiKey = saved; });

        const askbot = require('../../commands/askbot');
        const sock = new MockWASocket();
        await askbot.run({ sock, msg: textMessage('.askecho hi'), args: ['hi'] });

        const text = sock.getLastMessage().content.text;
        assert.ok(text.includes('GEMINI_API_KEY'));
        assert.ok(!text.toLowerCase().includes('error'));
    });

    it('.background should explain that REMOVE_BG_API_KEY is missing', async () => {
        // background.js destructures the key at load time; load it with the key unset.
        const savedEnv = process.env.REMOVE_BG_API_KEY;
        const savedCfg = config.REMOVE_BG_API_KEY;
        config.REMOVE_BG_API_KEY = null;
        delete require.cache[require.resolve('../../commands/background')];
        try {
            const background = require('../../commands/background');
            const sock = new MockWASocket();
            await background.run({ sock, msg: textMessage('.background'), args: [] });
            assert.ok(sock.getLastMessage().content.text.includes('REMOVE_BG_API_KEY'));
        } finally {
            config.REMOVE_BG_API_KEY = savedCfg;
            if (savedEnv !== undefined) process.env.REMOVE_BG_API_KEY = savedEnv;
            delete require.cache[require.resolve('../../commands/background')];
        }
    });

    it('.changelog should reject invalid commit numbers without crashing', async () => {
        const changelog = require('../../commands/changelog');
        const sock = new MockWASocket();
        await changelog.run({ sock, msg: textMessage('.changelog 0'), args: ['0'] });
        assert.ok(sock.getLastMessage().content.text.includes('must be >= 1'));
    });
});
