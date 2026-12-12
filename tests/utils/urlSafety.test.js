/**
 * Tests for utils/urlSafety.js and the .ss guard.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { isBlockedAddress, checkPublicUrl } = require('../../utils/urlSafety');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');

const fakeLookup = (table) => async (host) => {
    if (!(host in table)) throw new Error('ENOTFOUND');
    return table[host];
};

describe('isBlockedAddress', () => {
    it('blocks loopback, private, link-local, CGNAT and multicast addresses', () => {
        for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
            '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', 'fc00::5',
            '::ffff:127.0.0.1', '::ffff:192.168.0.10', 'not-an-ip']) {
            assert.strictEqual(isBlockedAddress(ip), true, ip);
        }
    });

    it('allows public addresses', () => {
        for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
            assert.strictEqual(isBlockedAddress(ip), false, ip);
        }
    });
});

describe('checkPublicUrl', () => {
    const lookup = fakeLookup({
        'example.com': ['93.184.215.14'],
        'router.example': ['192.168.1.1'],
        'mixed.example': ['93.184.215.14', '127.0.0.1'],
    });

    it('accepts public http(s) sites', async () => {
        const r = await checkPublicUrl('https://example.com/page', { lookup });
        assert.deepStrictEqual(r, { ok: true, url: 'https://example.com/page' });
    });

    it('rejects local, private and odd URLs', async () => {
        for (const bad of [
            'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]/', 'http://192.168.1.1/admin',
            'http://router.example', 'http://mixed.example', 'http://169.254.169.254/latest/meta-data',
            'file:///C:/Windows/win.ini', 'ftp://example.com', 'https://user:pw@example.com',
            'http://printer.local', 'example.com', '', 'http://nonexistent.example',
            'http://0x7f.0.0.1', 'http://2130706433',
        ]) {
            const r = await checkPublicUrl(bad, { lookup });
            assert.strictEqual(r.ok, false, bad);
            assert.ok(r.reason);
        }
    });
});

describe('.ss command guard', () => {
    const ss = require('../../commands/ss');
    const original = { ...ss._deps };
    let launches;

    beforeEach(() => {
        launches = 0;
        ss._deps.puppeteer = { launch: async () => { launches++; throw new Error('no browser in tests'); } };
        ss._deps.browshScreenshot = async () => { throw new Error('no browsh in tests'); };
    });
    afterEach(() => Object.assign(ss._deps, original));

    for (const url of ['http://localhost:8080', 'http://192.168.1.1', 'file:///C:/secret.txt', 'http://[::1]']) {
        it(`refuses ${url} without launching a browser`, async () => {
            const sock = new MockWASocket();
            await ss.run({ sock, msg: createMockMessage({ message: createMockExtendedTextMessage(`.ss ${url}`) }), args: [url] });
            assert.strictEqual(launches, 0);
            assert.ok(sock.getLastMessage().content.text.startsWith('❌'));
        });
    }

    it('reports a failure without leaking stack traces or local paths', async () => {
        ss._deps.checkPublicUrl = async (u) => ({ ok: true, url: u });
        const sock = new MockWASocket();
        await ss.run({ sock, msg: createMockMessage({ message: createMockExtendedTextMessage('.ss https://example.com') }), args: ['https://example.com'] });
        const text = sock.getLastMessage().content.text;
        assert.ok(text.includes('Screenshot failed'));
        assert.ok(!/at .*\(|[A-Z]:\\|node_modules/.test(text), text);
    });
});
