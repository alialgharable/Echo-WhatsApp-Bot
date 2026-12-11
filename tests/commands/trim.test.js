/**
 * Tests for trim command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const TrimCommand = require('../../commands/trim');

describe('trim command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(TrimCommand.name, 'trim');
    assert.ok(TrimCommand.description);
  });
  
  it('should send error when no quoted audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.trim')
    });
    await TrimCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message is not audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.trim', { conversation: 'text' })
    });
    await TrimCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message has no audioMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.trim', { imageMessage: {} })
    });
    await TrimCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when missing time arguments', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.trim', { audioMessage: {} })
    });
    await TrimCommand.run({ sock, msg, args: [] });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Usage:'));
  });
  
  it('should send error when invalid time range', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.trim', { audioMessage: {} })
    });
    await TrimCommand.run({ sock, msg, args: ['10', '5'] });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Invalid time range'));
  });
});
