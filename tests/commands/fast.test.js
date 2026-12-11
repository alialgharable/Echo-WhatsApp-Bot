/**
 * Tests for fast command
 * 
 * Note: Full processing tests cannot be implemented because the commands use
 * imported downloadMediaMessage from @whiskeysockets/baileys which cannot be
 * mocked after module load. Only validation and error path tests are included.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockAudioMessage } = require('../../tests/mocks/mockSocket');

const FastCommand = require('../../commands/fast');

describe('fast command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(FastCommand.name, 'fast');
    assert.ok(FastCommand.description);
  });
  
  it('should send error when no quoted audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.fast')
    });
    
    await FastCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message is not audio', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.fast', { conversation: 'text' })
    });
    
    await FastCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
  
  it('should send error when quoted message has no audioMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.fast', { imageMessage: {} })
    });
    
    await FastCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an audio'));
  });
});
