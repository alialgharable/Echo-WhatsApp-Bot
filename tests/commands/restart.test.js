/**
 * Tests for restart command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const RestartCommand = require('../../commands/restart');

describe('restart command', () => {
  let originalExit;
  
  beforeEach(() => {
    // Save original process.exit
    originalExit = process.exit;
  });
  
  afterEach(() => {
    // Always restore process.exit, even if tests fail
    process.exit = originalExit;
  });
  
  it('should send a restart message', async () => {
    let exitCode = null;
    process.exit = (code) => { exitCode = code; };
    
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.restart')
    });
    
    await RestartCommand.run({ sock, msg });
    
    // Small delay to ensure message is fully processed
    await new Promise(resolve => setTimeout(resolve, 10));
    
    // Should have sent a message before exiting
    assert.ok(sock.getAllMessages().length >= 1, 'Should send at least one message');
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text, 'Message should have text content');
    // The restart messages contain various text, check for common patterns
    const text = sentMsg.content.text.toLowerCase();
    // Check for various restart-related keywords
    const restartKeywords = ['restart', 'reboot', 'turning', 'nap', 'clearing', 'exit', 'died', 'respawn', 'off and on'];
    const hasKeyword = restartKeywords.some(keyword => text.includes(keyword));
    assert.ok(
      hasKeyword,
      `Message should contain restart-related text, got: "${sentMsg.content.text}"`
    );
    
    // Verify exit code
    assert.strictEqual(exitCode, 0);
  });
  
  it('should be owner only', async () => {
    assert.strictEqual(RestartCommand.ownerOnly, true);
  });
  
  it('should send different messages on multiple calls', async () => {
    const messages = [];
    const originalExit = process.exit;
    
    for (let i = 0; i < 5; i++) {
      const sock = new MockWASocket();
      const msg = createMockMessage({
        message: createMockExtendedTextMessage('.restart')
      });
      
      // Temporarily override process.exit
      process.exit = () => {};
      
      await RestartCommand.run({ sock, msg });
      
      if (sock.getAllMessages().length > 0) {
        messages.push(sock.getLastMessage().content.text);
      }
    }
    
    // Restore process.exit after loop
    process.exit = originalExit;
    
    // Should have collected some messages
    assert.ok(messages.length > 0);
    // Messages should be different (randomly selected)
    const uniqueMessages = new Set(messages);
    assert.ok(uniqueMessages.size > 1 || messages.length === 1);
  });
});
