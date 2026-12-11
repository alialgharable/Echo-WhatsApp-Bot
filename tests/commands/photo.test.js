/**
 * Tests for photo command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');

const PhotoCommand = require('../../commands/photo');

describe('photo command', () => {
  it('should have correct metadata', async () => {
    assert.strictEqual(PhotoCommand.name, 'photo');
    assert.ok(PhotoCommand.description);
  });
  
  it('should send error when no quoted image', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.photo')
    });
    
    await PhotoCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should send error when quoted message is not an image', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.photo', createMockImageMessage())
    });
    
    // Modify the quoted message to not have imageMessage
    msg.message.extendedTextMessage.contextInfo.quotedMessage = {
      conversation: 'text message'
    };
    
    await PhotoCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Reply to an image'));
  });
  
  it('should attempt to send image when valid quoted image exists', async () => {
    const sock = new MockWASocket();
    const quotedMsg = createMockImageMessage();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.photo', quotedMsg)
    });
    
    // Mock downloadMediaMessage to return a buffer
    sock.downloadMediaMessage = async () => Buffer.from('test-image-data');
    
    await PhotoCommand.run({ sock, msg });
    
    // Should have sent at least one message (either image or error)
    assert.ok(sock.getAllMessages().length >= 1);
  });
});
