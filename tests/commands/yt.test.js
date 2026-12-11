/**
 * Tests for yt command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const YtCommand = require('../../commands/yt');

describe('yt command', () => {
  it('should load successfully', () => {
    assert.ok(YtCommand);
    assert.strictEqual(YtCommand.name, 'yt');
    assert.ok(YtCommand.description);
    assert.ok(YtCommand.run);
  });

  it('should handle no arguments', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.yt')
    });

    await YtCommand.run({ sock, msg, args: [] });

    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg);
    assert.ok(sentMsg.content.text.includes('Usage:'));
    assert.ok(sentMsg.content.text.includes('.yt'));
  });
});
