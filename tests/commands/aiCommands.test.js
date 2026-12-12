/**
 * Tests for .explain, .translate, .write and .summarize.
 * The AI provider is a fake that records requests; nothing reaches Gemini.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');

const ai = require('../../services/ai');
const { AIError } = require('../../services/ai/errors');
const config = require('../../config');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../mocks/mockSocket');

const explain = require('../../commands/explain');
const translate = require('../../commands/translate');
const write = require('../../commands/write');
const summarize = require('../../commands/summarize');

const LONG = 'The committee met on Monday to review the budget. ' .repeat(10);

function message(text, quoted) {
    return createMockMessage({ message: createMockExtendedTextMessage(text, quoted) });
}

let provider;
function useProvider(answer) {
    provider = {
        calls: [],
        name: 'fake',
        model: 'fake',
        async generate(req) {
            this.calls.push(req);
            return typeof answer === 'function' ? answer(req) : answer;
        },
    };
    ai._setProvider(provider);
}

async function run(cmd, text, args, quoted) {
    const sock = new MockWASocket();
    const msg = message(text, quoted);
    await cmd.run({ sock, msg, args });
    return { sock, msg, reply: sock.getLastMessage() };
}

beforeEach(() => {
    ai._resetRateLimits();
    useProvider('ANSWER');
});
afterEach(() => {
    ai._setProvider(null);
    ai._resetRateLimits();
});

describe('shared behaviour of AI commands', () => {
    const commands = [
        ['explain', explain, []],
        ['translate', translate, ['fr']],
        ['write', write, ['fix']],
        ['summarize', summarize, []],
    ];

    for (const [name, cmd, args] of commands) {
        it(`.${name} is a public text command (works when media mode is off)`, () => {
            assert.ok(!cmd.requiresMedia);
            assert.ok(!cmd.ownerOnly);
        });

        it(`.${name} explains a missing GEMINI_API_KEY`, async () => {
            ai._setProvider(null);
            const saved = config.geminiApiKey;
            config.geminiApiKey = null;
            try {
                const { reply } = await run(cmd, `.${name}`, [...args, ...LONG.split(' ')]);
                assert.ok(reply.content.text.includes('GEMINI_API_KEY'));
            } finally {
                config.geminiApiKey = saved;
            }
        });

        it(`.${name} turns API failures into friendly replies`, async () => {
            for (const code of ['rate_limited', 'unavailable', 'timeout', 'network', 'blocked']) {
                ai._resetRateLimits();
                useProvider(() => { throw new AIError(code, 'internal detail'); });
                const { reply } = await run(cmd, `.${name}`, [...args, ...LONG.split(' ')]);
                assert.strictEqual(reply.content.text, new AIError(code).userMessage);
                assert.ok(!reply.content.text.includes('internal detail'));
            }
        });

        it(`.${name} replies to the command message`, async () => {
            const { reply, msg } = await run(cmd, `.${name}`, [...args, ...LONG.split(' ')]);
            assert.strictEqual(reply.options.quoted, msg);
        });

        it(`.${name} enforces the per-user rate limit`, async () => {
            await run(cmd, `.${name}`, [...args, ...LONG.split(' ')]);
            const { reply } = await run(cmd, `.${name}`, [...args, ...LONG.split(' ')]);
            assert.ok(reply.content.text.includes('Please wait'));
            assert.strictEqual(provider.calls.length, 1);
        });
    }
});

describe('.explain', () => {
    it('explains a replied message', async () => {
        const { reply } = await run(explain, '.explain', [], { conversation: 'The API is idempotent.' });
        assert.ok(reply.content.text.startsWith('💡'));
        assert.ok(reply.content.text.includes('ANSWER'));
        assert.ok(provider.calls[0].prompt.includes('The API is idempotent.'));
        assert.ok(/same language/i.test(provider.calls[0].system));
        assert.ok(/do not answer or carry it out/i.test(provider.calls[0].system));
    });

    it('explains text given after the command, and captions of replied media', async () => {
        await run(explain, '.explain', ['YOLO', 'means?']);
        assert.ok(provider.calls[0].prompt.includes('YOLO means?'));
        ai._resetRateLimits();
        const img = createMockImageMessage();
        img.imageMessage.caption = 'caption text';
        await run(explain, '.explain', [], img);
        assert.ok(provider.calls[1].prompt.includes('caption text'));
    });

    it('shows usage with no text and no reply', async () => {
        const { reply } = await run(explain, '.explain', []);
        assert.ok(reply.content.text.includes('Reply to a message'));
        assert.strictEqual(provider.calls.length, 0);
    });

    it('rejects very long text before calling the AI', async () => {
        const { reply } = await run(explain, '.explain', ['x'.repeat(7000)]);
        assert.ok(reply.content.text.includes('too long'));
        assert.strictEqual(provider.calls.length, 0);
    });
});

describe('.translate', () => {
    it('parses the target language from codes, names and "to"', () => {
        const p = translate._parseArgs;
        assert.deepStrictEqual(p(['fr']), { target: 'French', rest: [] });
        assert.deepStrictEqual(p(['Arabic', 'hello']), { target: 'Arabic', rest: ['hello'] });
        assert.deepStrictEqual(p(['to', 'Tagalog', 'salamat']), { target: 'Tagalog', rest: ['salamat'] });
        assert.deepStrictEqual(p(['hello', 'world']), { target: 'English', rest: ['hello', 'world'] });
        assert.ok(p(['to']).error);
        assert.ok(p(['to', '1234']).error);
    });

    it('does not mistake everyday words for language codes', () => {
        const p = translate._parseArgs;
        assert.deepStrictEqual(p(['hi', 'there']), { target: 'English', rest: ['hi', 'there'] });
        assert.deepStrictEqual(p(['no', 'problem']), { target: 'English', rest: ['no', 'problem'] });
        assert.deepStrictEqual(p(['it', 'is', 'late']), { target: 'English', rest: ['it', 'is', 'late'] });
        assert.deepStrictEqual(p(['it']), { target: 'Italian', rest: [] });
        assert.deepStrictEqual(p(['to', 'it', 'ciao']), { target: 'Italian', rest: ['ciao'] });
        assert.strictEqual(translate._lookupLanguage('constructor'), null);
    });

    it('translates a replied message and shows source and target languages', async () => {
        useProvider('{"source_language": "Arabic", "translation": "Good morning"}');
        const { reply } = await run(translate, '.translate', ['en'], { conversation: 'صباح الخير' });
        assert.strictEqual(reply.content.text, '🌐 *Arabic → English*\n\nGood morning');
        const req = provider.calls[0];
        assert.strictEqual(req.json, true);
        assert.ok(req.prompt.includes('صباح الخير'));
        assert.ok(req.prompt.includes('Target language: English'));
    });

    it('defaults to English and handles a missing source language', async () => {
        useProvider('{"translation": "Hello"}');
        const { reply } = await run(translate, '.translate', ['bonjour']);
        assert.ok(reply.content.text.includes('→ English'));
        assert.ok(reply.content.text.endsWith('Hello'));
    });

    it('rejects malformed AI answers', async () => {
        for (const bad of ['plain text', '{"source_language": "French"}', '{"translation": 5}']) {
            ai._resetRateLimits();
            useProvider(bad);
            const { reply } = await run(translate, '.translate', ['fr', 'hello']);
            assert.strictEqual(reply.content.text, new AIError('bad_response').userMessage);
        }
    });

    it('shows usage without text', async () => {
        const { reply } = await run(translate, '.translate', ['fr']);
        assert.ok(reply.content.text.includes('Examples'));
        assert.strictEqual(provider.calls.length, 0);
    });
});

describe('.write', () => {
    it('parses actions and tones', () => {
        const p = write._parseArgs;
        assert.deepStrictEqual(p(['fix', 'i has went']), { action: 'fix', tone: undefined, rest: ['i has went'] });
        assert.deepStrictEqual(p(['improve', 'formal', 'hey']), { action: 'improve', tone: 'formal', rest: ['hey'] });
        assert.deepStrictEqual(p(['friendly', 'see', 'you']), { action: 'rewrite', tone: 'friendly', rest: ['see', 'you'] });
        assert.deepStrictEqual(p(['hello']), { action: undefined, tone: undefined, rest: ['hello'] });
        assert.deepStrictEqual(p(['constructor']), { action: undefined, tone: undefined, rest: ['constructor'] });
    });

    it('shows the menu without a valid action', async () => {
        for (const args of [[], ['hello', 'there']]) {
            const { reply } = await run(write, '.write', args);
            assert.ok(reply.content.text.includes('Writing assistant'));
        }
        assert.strictEqual(provider.calls.length, 0);
    });

    for (const action of Object.keys(write.ACTIONS)) {
        it(`.write ${action} sends the right task and labels the answer`, async () => {
            const { reply } = await run(write, '.write', [action, 'some', 'text']);
            assert.ok(provider.calls[0].prompt.includes(write.ACTIONS[action].task));
            assert.ok(reply.content.text.startsWith(`✍️ *${write.ACTIONS[action].label}*`));
        });
    }

    it('adds the tone and works on replied messages', async () => {
        const { reply } = await run(write, '.write', ['improve', 'formal'], { conversation: 'gonna be late lol' });
        assert.ok(provider.calls[0].prompt.includes('formal tone'));
        assert.ok(provider.calls[0].prompt.includes('gonna be late lol'));
        assert.ok(reply.content.text.includes('(formal)'));
    });

    it('asks for text when the action has none', async () => {
        const { reply } = await run(write, '.write', ['fix']);
        assert.ok(reply.content.text.includes('Reply to a message with `.write fix`'));
    });
});

describe('.summarize', () => {
    it('summarises a replied long message with the default bullet style', async () => {
        const { reply } = await run(summarize, '.summarize', [], { conversation: LONG });
        assert.ok(reply.content.text.startsWith('📋 *Key points*'));
        assert.ok(provider.calls[0].prompt.includes(summarize.STYLES.bullets.task));
        assert.ok(provider.calls[0].prompt.includes('The committee met'));
    });

    it('supports short and detailed styles and pasted text', async () => {
        await run(summarize, '.summarize', ['short', ...LONG.split(' ')]);
        assert.ok(provider.calls[0].prompt.includes(summarize.STYLES.short.task));
        ai._resetRateLimits();
        const { reply } = await run(summarize, '.summarize', ['detailed'], { conversation: LONG });
        assert.ok(reply.content.text.startsWith('📋 *Detailed summary*'));
    });

    it('refuses text that is already short, without calling the AI', async () => {
        const { reply } = await run(summarize, '.summarize', [], { conversation: 'ok see you at 5' });
        assert.ok(reply.content.text.includes('already short'));
        assert.strictEqual(provider.calls.length, 0);
    });

    it('rejects text over the limit before calling the AI', async () => {
        const huge = 'word '.repeat(summarize.MAX_INPUT_CHARS / 4);
        const { reply } = await run(summarize, '.summarize', [], { conversation: huge });
        assert.ok(reply.content.text.includes('too long'));
        assert.strictEqual(provider.calls.length, 0);
    });

    it('shows usage with nothing to summarise', async () => {
        const { reply } = await run(summarize, '.summarize', []);
        assert.ok(reply.content.text.includes('Reply to a long message'));
    });

    it('is a new command, not the removed .summary', () => {
        const fs = require('fs');
        const path = require('path');
        assert.strictEqual(summarize.name, 'summarize');
        assert.ok(!fs.existsSync(path.join(__dirname, '../../commands/summary.js')));
    });
});
