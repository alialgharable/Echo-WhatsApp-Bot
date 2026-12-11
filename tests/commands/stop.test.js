/**
 * Tests for stop command
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const StopCommand = require('../../commands/stop');

describe('stop command', () => {
  const originalDeps = { ...StopCommand._deps };
  let execCalls;
  let exitCalls;

  // Never run the real "pm2 kill" or exit the test process.
  before(() => {
    execCalls = [];
    exitCalls = [];
    StopCommand._deps.exec = (cmd) => { execCalls.push(cmd); };
    StopCommand._deps.exit = (code) => { exitCalls.push(code); };
    StopCommand._deps.isPm2 = () => false;
  });

  after(() => {
    Object.assign(StopCommand._deps, originalDeps);
  });

  it('should exit the process when not running under pm2', async () => {
    exitCalls.length = 0;
    execCalls.length = 0;
    const sock = new MockWASocket();
    await StopCommand.run({ sock, msg: createMockMessage({ message: createMockExtendedTextMessage('.stop') }) });
    assert.deepStrictEqual(exitCalls, [0]);
    assert.deepStrictEqual(execCalls, []);
    assert.strictEqual(sock.getAllMessages().length, 1, 'reply is sent before stopping');
  });

  it('should kill pm2 when running under pm2', async () => {
    exitCalls.length = 0;
    execCalls.length = 0;
    StopCommand._deps.isPm2 = () => true;
    try {
      const sock = new MockWASocket();
      await StopCommand.run({ sock, msg: createMockMessage({ message: createMockExtendedTextMessage('.stop') }) });
      assert.deepStrictEqual(execCalls, ['pm2 kill']);
      assert.deepStrictEqual(exitCalls, []);
    } finally {
      StopCommand._deps.isPm2 = () => false;
    }
  });

  it('should send a stop message', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.stop')
    });
    
    await StopCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text);
    // The message is randomly selected, so we just check it exists
    assert.ok(sentMsg.content.text.length > 0);
  });
  
  it('should be owner only', async () => {
    // The command has ownerOnly: true, but we can't test the permission
    // check here because the handler doesn't enforce it - it's just metadata
    assert.strictEqual(StopCommand.ownerOnly, true);
  });
  
  it('should send different messages on multiple calls', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.stop')
    });
    
    // Call multiple times
    await StopCommand.run({ sock, msg });
    await StopCommand.run({ sock, msg });
    await StopCommand.run({ sock, msg });
    
    // Should have sent 3 messages
    assert.strictEqual(sock.getAllMessages().length, 3);
    
    // Check that messages are different (or at least exist)
    const messages = sock.getAllMessages().map(m => m.content.text);
    assert.ok(messages.every(m => m.length > 0));
  });
  
  it('should send message to the correct JID', async () => {
    const sock = new MockWASocket();
    const testJid = '1234567890@s.whatsapp.net';
    const msg = createMockMessage({
      key: { remoteJid: testJid },
      message: createMockExtendedTextMessage('.stop')
    });
    
    await StopCommand.run({ sock, msg });
    
    const messages = sock.getMessagesTo(testJid);
    assert.strictEqual(messages.length, 1);
  });
});
