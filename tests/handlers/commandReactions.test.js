/**
 * Global command reactions (utils/commandReactions.js + handleMessage).
 *
 * Reference behaviour is .transcribe: the reaction goes on the command
 * message; a "working" reaction while busy; extended with a final ✅ / ❌.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage, createMockAudioMessage } = require('../mocks/mockSocket');
const reactions = require('../../utils/commandReactions');
const handleMessage = require('../../handlers/handleMessage');
const mediaMode = require('../../helper_commands/mediaMode');
const config = require('../../config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = async (fn) => {
    const orig = console.error;
    console.error = () => {};
    try { return await fn(); } finally { console.error = orig; }
};

function commandMsg(text, quoted) {
    const msg = createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });
    msg.key.id = `cmd-${Math.random()}`;
    msg.messageTimestamp = undefined; // skip the message store
    return msg;
}

describe('runWithReactions (unit)', () => {
    const run = (sock, msg, command, body, delayMs = 30) =>
        reactions.runWithReactions({ sock, msg, command, run: (s) => body(s), delayMs });

    it('quick success: only ✅ (no ⏳ flicker)', async () => {
        const sock = new MockWASocket();
        await run(sock, commandMsg('.x'), {}, async (s) => s.sendMessage('j', { text: 'pong' }));
        assert.deepStrictEqual(sock.getReactions(), ['✅']);
        assert.strictEqual(sock.getLastMessage().content.text, 'pong');
    });

    it('slow success: ⏳ then ✅', async () => {
        const sock = new MockWASocket();
        await run(sock, commandMsg('.x'), {}, async (s) => { await sleep(80); await s.sendMessage('j', { text: 'done' }); });
        assert.deepStrictEqual(sock.getReactions(), ['⏳', '✅']);
    });

    it('thrown errors end in ❌ (quick and slow), never stuck on ⏳', async () => {
        await quiet(async () => {
            const a = new MockWASocket();
            await run(a, commandMsg('.x'), {}, async () => { throw new Error('boom'); });
            assert.deepStrictEqual(a.getReactions(), ['❌']);
            const b = new MockWASocket();
            await run(b, commandMsg('.x'), {}, async () => { await sleep(80); throw new Error('boom'); });
            assert.deepStrictEqual(b.getReactions(), ['⏳', '❌']);
        });
    });

    it('error, refusal, cooldown and usage replies end in ❌', async () => {
        for (const text of ['❌ Reply to an image', '🔒 View Once', '⏳ Please wait 5s', '⌛ timed out', '🚦 busy', '⚠️ down', '🌐 offline', 'Usage: .welcome on|off']) {
            const sock = new MockWASocket();
            await run(sock, commandMsg('.x'), {}, async (s) => s.sendMessage('j', { text }));
            assert.deepStrictEqual(sock.getReactions(), ['❌'], text);
        }
    });

    it('informational and progress replies still end in ✅', async () => {
        for (const texts of [['ℹ️ Media mode is already ENABLED.'], ['🎥 Downloading video...', '🎬 done'], ['🔇 No speech was detected.']]) {
            const sock = new MockWASocket();
            await run(sock, commandMsg('.x'), {}, async (s) => { for (const text of texts) await s.sendMessage('j', { text }); });
            assert.deepStrictEqual(sock.getReactions(), ['✅'], texts.join(' / '));
        }
    });

    it("keeps a command's own working reaction (like .transcribe) instead of ⏳", async () => {
        const sock = new MockWASocket();
        const msg = commandMsg('.x');
        await run(sock, msg, {}, async (s) => {
            await s.sendMessage(msg.key.remoteJid, { react: { text: '🎧', key: msg.key } });
            await sleep(80);
            await s.sendMessage('j', { text: 'transcript' });
        });
        assert.deepStrictEqual(sock.getReactions(), ['🎧', '✅']);
    });

    it('reacts to the command message, not to a replied-to message', async () => {
        const sock = new MockWASocket();
        const msg = commandMsg('.x', createMockImageMessage());
        await run(sock, msg, {}, async (s) => s.sendMessage('j', { text: 'ok' }));
        assert.strictEqual(sock.reactions[0].key, msg.key);
        assert.notStrictEqual(sock.reactions[0].key.id, msg.message.extendedTextMessage.contextInfo.stanzaId);
    });

    it('reactions: false opts out', async () => {
        const sock = new MockWASocket();
        await run(sock, commandMsg('.x'), { reactions: false }, async (s) => { await sleep(60); await s.sendMessage('j', { text: '❌ x' }); });
        assert.deepStrictEqual(sock.getReactions(), []);
    });

    it('reactBeforeRun reacts ✅ before the command runs (for commands that exit)', async () => {
        const sock = new MockWASocket();
        const order = [];
        const origSend = sock.sendMessage.bind(sock);
        sock.sendMessage = async (j, c, o) => { order.push(c.react ? `react:${c.react.text}` : 'reply'); return origSend(j, c, o); };
        await run(sock, commandMsg('.stop'), { reactBeforeRun: true }, async (s) => s.sendMessage('j', { text: 'bye' }));
        assert.deepStrictEqual(order, ['react:✅', 'reply']);
    });

    it('a failing reaction never breaks the command', async () => {
        const sock = new MockWASocket();
        const origSend = sock.sendMessage.bind(sock);
        sock.sendMessage = async (j, c, o) => { if (c.react) throw new Error('react failed'); return origSend(j, c, o); };
        await quiet(() => run(sock, commandMsg('.x'), {}, async (s) => { await sleep(60); await s.sendMessage('j', { text: 'still sent' }); }));
        assert.strictEqual(sock.getLastMessage().content.text, 'still sent');
    });

    it('commands still see every other socket property through the tracking view', async () => {
        const sock = new MockWASocket();
        sock.user = { id: 'bot@s.whatsapp.net' };
        let seen;
        await run(sock, commandMsg('.x'), {}, async (s) => {
            seen = { user: s.user, meta: await s.groupMetadata('g@g.us'), logger: s.logger };
        });
        assert.strictEqual(seen.user.id, 'bot@s.whatsapp.net');
        assert.strictEqual(seen.meta.id, 'g@g.us');
        assert.ok(seen.logger);
    });

    it('classifies failure texts', () => {
        assert.strictEqual(reactions.isFailureText('❌ no'), true);
        assert.strictEqual(reactions.isFailureText('  usage: .x'), true);
        assert.strictEqual(reactions.isFailureText('✅ saved'), false);
        assert.strictEqual(reactions.isFailureText('Hello ❌'), false);
        assert.strictEqual(reactions.isFailureText(undefined), false);
    });
});

describe('reactions through the real handler', () => {
    const transcribe = require('../../commands/transcribe');
    const photo = require('../../commands/photo');
    const stop = require('../../commands/stop');
    const saved = {
        transcribe: { ...transcribe._deps },
        photo: photo._deps.downloadMediaMessage,
        stop: { ...stop._deps },
        key: config.geminiApiKey,
    };

    beforeEach(() => transcribe._resetCooldowns());
    afterEach(() => {
        Object.assign(transcribe._deps, saved.transcribe);
        photo._deps.downloadMediaMessage = saved.photo;
        Object.assign(stop._deps, saved.stop);
        config.geminiApiKey = saved.key;
    });

    it('.ping: reply plus ✅', async () => {
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.ping'));
        assert.ok(sock.getAllMessages().length >= 1);
        assert.deepStrictEqual(sock.getReactions(), ['✅']);
    });

    it('unknown commands and normal text get no reaction', async () => {
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.definitelynotacommand'));
        await handleMessage(sock, commandMsg('hello everyone'));
        assert.deepStrictEqual(sock.getReactions(), []);
        assert.strictEqual(sock.getAllMessages().length, 0);
    });

    it('.poll still parses comma-separated options and reacts ✅; invalid input ❌', async () => {
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.poll What should we play tonight? Minecraft, Roblox, PUBG, Among Us'));
        const poll = sock.getAllMessages().find(m => m.content.poll);
        assert.deepStrictEqual(poll.content.poll.values, ['Minecraft', 'Roblox', 'PUBG', 'Among Us']);
        assert.strictEqual(poll.content.poll.name, 'What should we play tonight?');
        assert.deepStrictEqual(sock.getReactions(), ['✅']);

        const bad = new MockWASocket();
        await handleMessage(bad, commandMsg('.poll Only one? A'));
        assert.deepStrictEqual(bad.getReactions(), ['❌']);
    });

    it('.transcribe keeps its 🎧 working reaction and then shows the outcome', async () => {
        config.geminiApiKey = 'test-key';
        Object.assign(transcribe._deps, {
            checkBinary: () => ({ available: true }),
            downloadMediaMessage: async () => Buffer.from('audio'),
            probeMedia: async () => ({ hasAudio: true, hasVideo: false, durationSec: 4 }),
            transcribeFile: async () => { await sleep(900); return { text: 'hello', noSpeech: false }; },
        });
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.transcribe', createMockAudioMessage()));
        assert.deepStrictEqual(sock.getReactions(), ['🎧', '✅'], 'no ⏳ next to 🎧');
        assert.ok(sock.getLastMessage().content.text.includes('hello'));

        transcribe._resetCooldowns();
        transcribe._deps.transcribeFile = async () => { throw new (require('../../services/transcription').TranscriptionError)('api_error', 'x', new Error('fetch failed')); };
        const failing = new MockWASocket();
        await quiet(() => handleMessage(failing, commandMsg('.transcribe', createMockAudioMessage())));
        assert.deepStrictEqual(failing.getReactions(), ['🎧', '❌'], 'no longer left on 🎧 after a failure');
    });

    it('a reply-based media command reacts on the command message', async (t) => {
        if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
        photo._deps.downloadMediaMessage = async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
        const sock = new MockWASocket();
        const msg = commandMsg('.photo', createMockImageMessage());
        await handleMessage(sock, msg);
        assert.ok(Buffer.isBuffer(sock.getLastMessage().content.image));
        assert.deepStrictEqual(sock.getReactions(), ['✅']);
        assert.strictEqual(sock.reactions[0].key.id, msg.key.id);
    });

    it('a long-running media command shows ⏳ then ✅', async (t) => {
        if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
        photo._deps.downloadMediaMessage = async () => { await sleep(1000); return Buffer.from([0xff, 0xd8, 0xff]); };
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.photo', createMockImageMessage()));
        assert.deepStrictEqual(sock.getReactions(), ['⏳', '✅']);
    });

    it('invalid arguments end in ❌ (.photo without a reply)', async (t) => {
        if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
        const sock = new MockWASocket();
        await handleMessage(sock, commandMsg('.photo'));
        assert.ok(sock.getLastMessage().content.text.includes('Reply to an image'));
        assert.deepStrictEqual(sock.getReactions(), ['❌']);
    });

    it('handler refusals keep their text and add ❌ (owner-only, View Once)', async (t) => {
        const sock = new MockWASocket();
        const nonOwner = commandMsg('.mediaoff');
        nonOwner.key.participant = '5555555555@s.whatsapp.net';
        await handleMessage(sock, nonOwner);
        assert.ok(sock.getLastMessage().content.text.includes('owner-only'));
        assert.deepStrictEqual(sock.getReactions(), ['❌']);

        if (!mediaMode.isMediaEnabled()) return t.skip('media mode is off on this machine');
        const vo = new MockWASocket();
        const img = createMockImageMessage();
        img.imageMessage.viewOnce = true;
        await handleMessage(vo, commandMsg('.sticker', img));
        assert.ok(vo.getLastMessage().content.text.includes('View Once'));
        assert.deepStrictEqual(vo.getReactions(), ['❌']);
    });

    it('.stop reacts ✅ before replying and exiting', async () => {
        let exited = false;
        Object.assign(stop._deps, { isPm2: () => false, exit: () => { exited = true; }, exec: () => {} });
        const sock = new MockWASocket();
        const order = [];
        const origSend = sock.sendMessage.bind(sock);
        sock.sendMessage = async (j, c, o) => { order.push(c.react ? `react:${c.react.text}` : 'reply'); return origSend(j, c, o); };
        const msg = commandMsg('.stop');
        msg.key.fromMe = true; // the bot's own account is an owner
        await handleMessage(sock, msg);
        assert.deepStrictEqual(order, ['react:✅', 'reply']);
        assert.strictEqual(exited, true);
    });
});

describe('explicit failure signal', () => {
    it('markCommandFailed() turns the final reaction into ❌ without changing the reply', async () => {
        const sock = new MockWASocket();
        await reactions.runWithReactions({
            sock, msg: commandMsg('.x'), command: {},
            run: async (s) => { await s.sendMessage('j', { text: '🤖 *Echo:*\n\n🚦 busy' }); s.markCommandFailed(); },
        });
        assert.strictEqual(sock.getLastMessage().content.text, '🤖 *Echo:*\n\n🚦 busy');
        assert.deepStrictEqual(sock.getReactions(), ['❌']);
    });

    it('.askecho marks a Gemini failure as ❌', async () => {
        const askbot = require('../../commands/askbot');
        const { GoogleGenerativeAI } = require('@google/generative-ai');
        const orig = GoogleGenerativeAI.prototype.getGenerativeModel;
        const savedKey = config.geminiApiKey;
        const cooldown = require('../../helper_commands/cooldown');
        const savedCheck = cooldown.checkGlobalCooldown;
        // Never touch the real memory.json / cooldown.json files.
        const memory = require('../../helper_commands/memory');
        const savedMemory = { getUserState: memory.getUserState, updateUserHistory: memory.updateUserHistory, markSystemSent: memory.markSystemSent };
        memory.getUserState = () => ({ history: [], systemSent: true });
        memory.updateUserHistory = () => {};
        memory.markSystemSent = () => {};
        config.geminiApiKey = 'test-key';
        cooldown.checkGlobalCooldown = () => ({ blocked: false });
        GoogleGenerativeAI.prototype.getGenerativeModel = () => ({ generateContent: async () => { throw Object.assign(new Error('quota'), { status: 429 }); } });
        try {
            const sock = new MockWASocket();
            await quiet(() => reactions.runWithReactions({
                sock, msg: commandMsg('.askecho hi'), command: askbot,
                run: (s) => askbot.run({ sock: s, msg: commandMsg('.askecho hi'), args: ['hi'] }),
            }));
            assert.ok(sock.getLastMessage().content.text.startsWith('🤖'));
            assert.deepStrictEqual(sock.getReactions(), ['❌']);
        } finally {
            GoogleGenerativeAI.prototype.getGenerativeModel = orig;
            config.geminiApiKey = savedKey;
            cooldown.checkGlobalCooldown = savedCheck;
            Object.assign(memory, savedMemory);
        }
    });
});
