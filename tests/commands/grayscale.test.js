/**
 * Tests for grayscale command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const GrayscaleCommand = require('../../commands/grayscale');

describe('grayscale command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(GrayscaleCommand.name, 'grayscale');
    assert.ok(GrayscaleCommand.description);
  });
  
  it('should send error when no quoted image', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.grayscale')
    });
    await GrayscaleCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should send error when quoted message is not an image', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.grayscale', { conversation: 'text' })
    });
    await GrayscaleCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should send error when quoted message has no imageMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.grayscale', { videoMessage: {} })
    });
    await GrayscaleCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
});
