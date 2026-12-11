/**
 * Tests for blur command
 * 
 * Note: Full processing tests cannot be implemented because the commands use
 * imported downloadMediaMessage from @whiskeysockets/baileys which cannot be
 * mocked after module load. Only validation and error path tests are included.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');

const BlurCommand = require('../../commands/blur');

describe('blur command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
  });
  
  afterEach(() => {
    sock.reset();
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(BlurCommand.name, 'blur');
    assert.ok(BlurCommand.description);
  });
  
  it('should send error when no quoted image', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.blur')
    });
    
    await BlurCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should send error when quoted message is not an image', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.blur', { conversation: 'text' })
    });
    
    await BlurCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should send error when quoted message has no imageMessage', async () => {
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.blur', { videoMessage: {} })
    });
    
    await BlurCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
});
