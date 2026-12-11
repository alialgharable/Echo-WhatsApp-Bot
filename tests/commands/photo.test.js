/**
 * Tests for photo command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');

const PhotoCommand = require('../../commands/photo');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

function replyTo(quoted) {
  return createMockMessage({ message: createMockExtendedTextMessage('.photo', quoted) });
}

describe('photo command', () => {
  const originalDownload = PhotoCommand._deps.downloadMediaMessage;
  let downloadCalls;

  beforeEach(() => {
    downloadCalls = 0;
    PhotoCommand._deps.downloadMediaMessage = async () => {
      downloadCalls++;
      return JPEG;
    };
  });

  afterEach(() => {
    PhotoCommand._deps.downloadMediaMessage = originalDownload;
  });

  it('should have correct metadata', () => {
    assert.strictEqual(PhotoCommand.name, 'photo');
    assert.ok(PhotoCommand.description);
    assert.strictEqual(PhotoCommand.requiresMedia, true);
  });

  it('should send error when no quoted image', async () => {
    const sock = new MockWASocket();
    await PhotoCommand.run({ sock, msg: replyTo(null) });

    assert.ok(sock.getLastMessage().content.text.includes('Reply to an image'));
    assert.strictEqual(downloadCalls, 0);
  });

  it('should send error when quoted message is not an image', async () => {
    const sock = new MockWASocket();
    await PhotoCommand.run({ sock, msg: replyTo({ conversation: 'text message' }) });

    assert.ok(sock.getLastMessage().content.text.includes('Reply to an image'));
    assert.strictEqual(downloadCalls, 0);
  });

  it('should resend a normal quoted image', async () => {
    const sock = new MockWASocket();
    const msg = replyTo(createMockImageMessage());
    await PhotoCommand.run({ sock, msg });

    assert.strictEqual(downloadCalls, 1);
    const sent = sock.getAllMessages();
    assert.strictEqual(sent.length, 1);
    assert.ok(Buffer.isBuffer(sent[0].content.image));
    assert.strictEqual(sent[0].content.mimetype, 'image/jpeg');
    assert.strictEqual(sent[0].options.quoted, msg);
  });

  it('should resend an image quoted inside a disappearing-messages chat', async () => {
    PhotoCommand._deps.downloadMediaMessage = async () => { downloadCalls++; return PNG; };
    const sock = new MockWASocket();
    const inner = createMockExtendedTextMessage('.photo', createMockImageMessage());
    const msg = createMockMessage({ message: { ephemeralMessage: { message: inner } } });
    await PhotoCommand.run({ sock, msg });

    assert.strictEqual(downloadCalls, 1);
    assert.strictEqual(sock.getLastMessage().content.mimetype, 'image/png');
  });

  for (const wrapper of ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
    it(`should refuse View Once images (${wrapper}) without downloading`, async () => {
      const sock = new MockWASocket();
      await PhotoCommand.run({ sock, msg: replyTo({ [wrapper]: { message: createMockImageMessage() } }) });

      assert.strictEqual(downloadCalls, 0);
      const sent = sock.getAllMessages();
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0].content.image, undefined);
      assert.ok(sent[0].content.text.includes('View Once'));
    });
  }

  it('should refuse images flagged viewOnce: true without downloading', async () => {
    const sock = new MockWASocket();
    const quoted = createMockImageMessage();
    quoted.imageMessage.viewOnce = true;
    await PhotoCommand.run({ sock, msg: replyTo(quoted) });

    assert.strictEqual(downloadCalls, 0);
    assert.ok(sock.getLastMessage().content.text.includes('View Once'));
  });

  it('should report download failures without claiming success', async () => {
    PhotoCommand._deps.downloadMediaMessage = async () => { throw new Error('status code 410'); };
    const sock = new MockWASocket();
    await PhotoCommand.run({ sock, msg: replyTo(createMockImageMessage()) });

    const sent = sock.getAllMessages();
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].content.image, undefined);
    assert.ok(sent[0].content.text.includes('Could not download'));
  });

  it('should reject corrupted or empty media', async () => {
    for (const bad of [Buffer.alloc(0), Buffer.from('definitely not an image file'), null]) {
      PhotoCommand._deps.downloadMediaMessage = async () => bad;
      const sock = new MockWASocket();
      await PhotoCommand.run({ sock, msg: replyTo(createMockImageMessage()) });

      const sent = sock.getAllMessages();
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0].content.image, undefined);
      assert.ok(sent[0].content.text.includes('corrupted'));
    }
  });

  it('should report a failed send instead of claiming success', async () => {
    const sock = new MockWASocket();
    const realSend = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, content, options) => {
      if (content.image) throw new Error('upload failed');
      return realSend(jid, content, options);
    };
    await PhotoCommand.run({ sock, msg: replyTo(createMockImageMessage()) });

    const sent = sock.getAllMessages();
    assert.strictEqual(sent.length, 1);
    assert.ok(sent[0].content.text.includes('Failed to send'));
  });

  it('should detect image formats by magic bytes', () => {
    assert.strictEqual(PhotoCommand._detectImageFormat(JPEG), 'jpeg');
    assert.strictEqual(PhotoCommand._detectImageFormat(PNG), 'png');
    assert.strictEqual(PhotoCommand._detectImageFormat(Buffer.from('RIFF0000WEBPVP8 ')), 'webp');
    assert.strictEqual(PhotoCommand._detectImageFormat(Buffer.from('hello world!!')), null);
  });
});
