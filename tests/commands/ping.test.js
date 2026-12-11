/**
 * Tests for ping command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const PingCommand = require('../../commands/ping');

describe('ping command', () => {
  it('should respond with pong message', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.ping')
    });
    
    await PingCommand.run({ sock, msg });
    
    // Check that a message was sent
    assert.strictEqual(sock.getAllMessages().length, 1);
    
    // Check the message content
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text);
    assert.ok(sentMsg.content.text.includes('Pong'));
    assert.ok(sentMsg.content.text.includes('is online'));
  });

  it('should send message to the correct JID', async () => {
    const sock = new MockWASocket();
    const testJid = '1234567890@s.whatsapp.net';
    const msg = createMockMessage({
      key: { remoteJid: testJid },
      message: createMockExtendedTextMessage('.ping')
    });
    
    await PingCommand.run({ sock, msg });
    
    const messages = sock.getMessagesTo(testJid);
    assert.strictEqual(messages.length, 1);
  });

  it('should include bot name in response', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.ping')
    });
    
    await PingCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('🤖'));
  });

  it('should handle being called multiple times', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.ping')
    });
    
    // Call multiple times
    await PingCommand.run({ sock, msg });
    await PingCommand.run({ sock, msg });
    await PingCommand.run({ sock, msg });
    
    assert.strictEqual(sock.getAllMessages().length, 3);
  });
});
