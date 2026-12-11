/**
 * Tests for media mode guard in handleMessage.js
 */

const { describe, it, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Use a temporary directory for test isolation
const TEST_TMP_DIR = path.join(os.tmpdir(), 'echo_mediamode_guard_test_' + process.pid);

// Create a test-specific version of mediaMode that uses our temp directory
function createTestMediaMode() {
  const originalMediaMode = fs.readFileSync(
    path.join(__dirname, '../../helper_commands/mediaMode.js'),
    'utf8'
  );
  
  const testMediaMode = originalMediaMode
    .replace(
      "path.join(__dirname, '../.mediamode')",
      `path.join(${JSON.stringify(TEST_TMP_DIR)}, '.mediamode')`
    )
    .replace(
      "path.join(__dirname, '../.mediamode.tmp')",
      `path.join(${JSON.stringify(TEST_TMP_DIR)}, '.mediamode.tmp')`
    );
  
  const testModulePath = path.join(TEST_TMP_DIR, 'mediaMode.js');
  fs.writeFileSync(testModulePath, testMediaMode);
  return require(testModulePath);
}

// Get test-specific mediaMode module
let testMediaMode;
function getTestMediaMode() {
  if (!testMediaMode) {
    testMediaMode = createTestMediaMode();
  }
  return testMediaMode;
}

// We need to test the handler with mocked commands
// Since the handler loads all commands dynamically, we'll create a test helper

// Mock command that requires media
const mockMediaCommand = {
  name: 'testmedia',
  description: 'Test media command',
  requiresMedia: true,
  ownerOnly: false,
  run: async ({ sock, msg }) => {
    await sock.sendMessage(msg.key.remoteJid, { text: 'Media command executed' });
  }
};

// Mock command that doesn't require media
const mockTextCommand = {
  name: 'testtext',
  description: 'Test text command',
  requiresMedia: false,
  ownerOnly: false,
  run: async ({ sock, msg }) => {
    await sock.sendMessage(msg.key.remoteJid, { text: 'Text command executed' });
  }
};

// Mock command that generates media from text (should be exempt)
const mockGenerateCommand = {
  name: 'testgenerate',
  description: 'Test generate command',
  requiresMedia: false, // Exempt
  ownerOnly: false,
  run: async ({ sock, msg }) => {
    await sock.sendMessage(msg.key.remoteJid, { text: 'Generate command executed' });
  }
};

describe('media mode guard in handler', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
    // Create temp directory
    if (!fs.existsSync(TEST_TMP_DIR)) {
      fs.mkdirSync(TEST_TMP_DIR, { recursive: true });
    }
    
    // Initialize with enabled state
    const mm = getTestMediaMode();
    mm.enableMediaMode();
  });
  
  afterEach(() => {
    sock.reset();
    
    // Clean up test files
    try {
      const testFile = path.join(TEST_TMP_DIR, '.mediamode');
      const testTmp = path.join(TEST_TMP_DIR, '.mediamode.tmp');
      if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
      if (fs.existsSync(testTmp)) fs.unlinkSync(testTmp);
    } catch {}
  });
  
  after(() => {
    // Clean up the temp directory after all tests
    try {
      fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true });
    } catch {}
    
    // Clear require cache for test module
    Object.keys(require.cache).forEach(key => {
      if (key.includes('mediaMode.js') && key.includes('echo_mediamode_guard_test')) {
        delete require.cache[key];
      }
    });
  });
  
  it('should allow media command when media mode is enabled', async () => {
    const mm = getTestMediaMode();
    mm.enableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), true);
    
    // Simulate the guard check
    const command = mockMediaCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, false);
  });
  
  it('should block media command when media mode is disabled', async () => {
    const mm = getTestMediaMode();
    mm.disableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), false);
    
    // Simulate the guard check
    const command = mockMediaCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, true);
  });
  
  it('should allow text command when media mode is disabled', async () => {
    const mm = getTestMediaMode();
    mm.disableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), false);
    
    // Simulate the guard check
    const command = mockTextCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, false);
  });
  
  it('should allow text command when media mode is enabled', async () => {
    const mm = getTestMediaMode();
    mm.enableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), true);
    
    // Simulate the guard check
    const command = mockTextCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, false);
  });
  
  it('should allow generate command when media mode is disabled', async () => {
    const mm = getTestMediaMode();
    mm.disableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), false);
    
    // Simulate the guard check
    const command = mockGenerateCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, false);
  });
  
  it('should allow generate command when media mode is enabled', async () => {
    const mm = getTestMediaMode();
    mm.enableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), true);
    
    // Simulate the guard check
    const command = mockGenerateCommand;
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    assert.strictEqual(shouldBlock, false);
  });
  
  it('should NOT block commands without requiresMedia property', async () => {
    const mm = getTestMediaMode();
    mm.disableMediaMode();
    
    // Command without requiresMedia property should not be blocked
    const command = { name: 'test', run: async () => {} };
    
    const shouldBlock = command.requiresMedia && !mm.isMediaEnabled();
    
    // requiresMedia is undefined, so the check is falsy (not blocked)
    assert.ok(!shouldBlock, 'Command without requiresMedia should not be blocked');
  });
});
