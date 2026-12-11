/**
 * Tests for pitchhigh command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const PitchHighCommand = require('../../commands/pitchhigh');

describe('pitchhigh command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(PitchHighCommand.name, 'pitchhigh');
    assert.ok(PitchHighCommand.description);
  });
  
  it('should send error when no quoted audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.pitchhigh')
    });
    await PitchHighCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message is not audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.pitchhigh', { conversation: 'text' })
    });
    await PitchHighCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message has no audioMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.pitchhigh', { imageMessage: {} })
    });
    await PitchHighCommand.run({ sock, msg });
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
});
