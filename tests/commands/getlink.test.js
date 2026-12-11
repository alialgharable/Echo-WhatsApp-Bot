/**
 * Tests for getlink command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const GetLinkCommand = require('../../commands/getlink');

describe('getlink command', () => {
  it('should load successfully', () => {
    assert.ok(GetLinkCommand);
    assert.strictEqual(GetLinkCommand.name, 'getlink');
    assert.ok(GetLinkCommand.description);
    assert.ok(GetLinkCommand.run);
  });

  it('should handle no arguments', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.getlink')
    });

    await GetLinkCommand.run({ sock, msg, args: [] });

    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg);
    assert.ok(sentMsg.content.text.includes('Usage:'));
    assert.ok(sentMsg.content.text.includes('.getlink'));
  });
});
