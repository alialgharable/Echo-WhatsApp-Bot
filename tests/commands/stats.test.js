/**
 * Tests for stats command
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

// We need to use a proxy to mock messagestore since it's cached
const Module = require('module');
const originalRequire = Module.prototype.require;

describe('stats command', () => {
  let mockMessagestore;
  
  beforeEach(() => {
    // Create a mock messagestore
    mockMessagestore = {
      getLastMessages: () => []
    };
    
    // Override require for messagestore
    Module.prototype.require = function(id) {
      if (id === '../messagestore' || id.endsWith('messagestore.js') || id === '../../messagestore') {
        return mockMessagestore;
      }
      return originalRequire.apply(this, arguments);
    };
    
    // Clear the require cache for stats command
    delete require.cache[require.resolve('../../commands/stats')];
  });
  
  afterEach(() => {
    // Restore original require
    Module.prototype.require = originalRequire;
    
    // Clear the require cache
    delete require.cache[require.resolve('../../commands/stats')];
  });
  
  it('should send error when no messages stored', async () => {
    mockMessagestore.getLastMessages = () => [];
    
    const StatsCommand = require('../../commands/stats');
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.stats')
    });
    
    await StatsCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('No messages stored'));
  });
  
  it('should be owner only', async () => {
    // For this test, we don't need to mock messagestore
    Module.prototype.require = originalRequire;
    delete require.cache[require.resolve('../../commands/stats')];
    
    const StatsCommand = require('../../commands/stats');
    assert.strictEqual(StatsCommand.ownerOnly, true);
  });
  
  it('should include statistics in response', async () => {
    mockMessagestore.getLastMessages = () => [
      { sender: 'user1', text: 'Hello', time: Date.now() / 1000, pushName: 'User 1' },
      { sender: 'user2', text: 'Hi there', time: Date.now() / 1000, pushName: 'User 2' },
      { sender: 'user1', text: 'How are you?', time: Date.now() / 1000, pushName: 'User 1' }
    ];
    
    const StatsCommand = require('../../commands/stats');
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.stats')
    });
    
    await StatsCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text);
    assert.ok(sentMsg.content.text.includes('Chat Statistics'));
    assert.ok(sentMsg.content.text.includes('Messages'));
  });
});
