/**
 * Tests for uptime command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const UptimeCommand = require('../../commands/uptime');

describe('uptime command', () => {
  it('should send uptime message', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.uptime')
    });
    
    await UptimeCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text);
    assert.ok(sentMsg.content.text.includes('Uptime:'));
  });
  
  it('should include time units', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.uptime')
    });
    
    await UptimeCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    const text = sentMsg.content.text;
    
    // Should include at least one time unit
    assert.ok(
      text.includes('d') || text.includes('h') || text.includes('m') || text.includes('s'),
      'Should include time units (d, h, m, s)'
    );
  });
  
  it('should send to the correct JID', async () => {
    const sock = new MockWASocket();
    const testJid = '1234567890@s.whatsapp.net';
    const msg = createMockMessage({
      key: { remoteJid: testJid },
      message: createMockExtendedTextMessage('.uptime')
    });
    
    await UptimeCommand.run({ sock, msg });
    
    const messages = sock.getMessagesTo(testJid);
    assert.strictEqual(messages.length, 1);
  });
  
  it('should handle being called multiple times', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.uptime')
    });
    
    await UptimeCommand.run({ sock, msg });
    await UptimeCommand.run({ sock, msg });
    
    assert.strictEqual(sock.getAllMessages().length, 2);
  });
});
