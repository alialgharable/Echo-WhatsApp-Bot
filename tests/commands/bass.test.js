/**
 * Tests for bass command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const BassCommand = require('../../commands/bass');

describe('bass command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(BassCommand.name, 'bass');
    assert.ok(BassCommand.description);
  });
  
  it('should send error when no quoted audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.bass')
    });
    await BassCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message is not audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.bass', { conversation: 'text' })
    });
    await BassCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message has no audioMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.bass', { imageMessage: {} })
    });
    await BassCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
});
