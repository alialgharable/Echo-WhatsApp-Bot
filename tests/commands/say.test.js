/**
 * Tests for say command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const SayCommand = require('../../commands/say');

describe('say command', () => {
  it('should send the provided message', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.say Hello World')
    });
    
    await SayCommand.run({ sock, msg, args: ['Hello', 'World'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Hello World'));
  });

  it('should send error when no message provided', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.say')
    });
    
    await SayCommand.run({ sock, msg, args: [] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Usage'));
    assert.ok(sentMsg.content.text.includes('.say <message>'));
  });

  it('should handle multi-word messages', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.say This is a test message')
    });
    
    await SayCommand.run({ sock, msg, args: ['This', 'is', 'a', 'test', 'message'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('This is a test message'));
  });

  it('should include bot name in response', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.say Test')
    });
    
    await SayCommand.run({ sock, msg, args: ['Test'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('🤖'));
    assert.ok(sentMsg.content.text.includes('Says:'));
  });

  it('should send to the correct JID', async () => {
    const sock = new MockWASocket();
    const testJid = '9876543210@s.whatsapp.net';
    const msg = createMockMessage({
      key: { remoteJid: testJid },
      message: createMockExtendedTextMessage('.say Hi')
    });
    
    await SayCommand.run({ sock, msg, args: ['Hi'] });
    
    const messages = sock.getMessagesTo(testJid);
    assert.strictEqual(messages.length, 1);
    assert.ok(messages[0].content.text.includes('Hi'));
  });
});
