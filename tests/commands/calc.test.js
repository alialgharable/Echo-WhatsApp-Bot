/**
 * Tests for calc command
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');

const CalcCommand = require('../../commands/calc');

describe('calc command', () => {
  it('should calculate simple addition', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 5 + 3')
    });
    
    await CalcCommand.run({ sock, msg, args: ['5', '+', '3'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('8'));
    assert.ok(sentMsg.content.text.includes('Result:'));
  });

  it('should calculate multiplication', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 4 * 3')
    });
    
    await CalcCommand.run({ sock, msg, args: ['4', '*', '3'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('12'));
  });

  it('should calculate subtraction', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 10 - 3')
    });
    
    await CalcCommand.run({ sock, msg, args: ['10', '-', '3'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('7'));
  });

  it('should calculate division', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 10 / 2')
    });
    
    await CalcCommand.run({ sock, msg, args: ['10', '/', '2'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('5'));
  });

  it('should handle complex expressions', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 5 + 3 * 2')
    });
    
    await CalcCommand.run({ sock, msg, args: ['5', '+', '3', '*', '2'] });
    
    const sentMsg = sock.getLastMessage();
    // 5 + 3 * 2 = 11
    assert.ok(sentMsg.content.text.includes('11'));
  });

  it('should send error when no expression provided', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc')
    });
    
    await CalcCommand.run({ sock, msg, args: [] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Usage'));
    assert.ok(sentMsg.content.text.includes('.calc'));
  });

  it('should send error for invalid characters', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc abc')
    });
    
    await CalcCommand.run({ sock, msg, args: ['abc'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Invalid characters'));
  });

  it('should send error for invalid expression', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 5 + * 3')
    });
    
    await CalcCommand.run({ sock, msg, args: ['5', '+', '*', '3'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('Invalid math expression'));
  });

  it('should handle decimal numbers', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.calc 5.5 + 2.5')
    });
    
    await CalcCommand.run({ sock, msg, args: ['5.5', '+', '2.5'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('8'));
  });
});
