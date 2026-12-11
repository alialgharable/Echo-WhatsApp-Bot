/**
 * Tests for slow command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const SlowCommand = require('../../commands/slow');

describe('slow command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(SlowCommand.name, 'slow');
    assert.ok(SlowCommand.description);
  });
  
  it('should send error when no quoted audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.slow')
    });
    await SlowCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message is not audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.slow', { conversation: 'text' })
    });
    await SlowCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message has no audioMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.slow', { imageMessage: {} })
    });
    await SlowCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
});
