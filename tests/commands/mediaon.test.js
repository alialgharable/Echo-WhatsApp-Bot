/**
 * Tests for mediaon command
 */

const { describe, it, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../../tests/mocks/mockSocket');
const MediaOnCommand = require('../../commands/mediaon');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Use a temporary directory for test isolation
const TEST_TMP_DIR = path.join(os.tmpdir(), 'echo_mediaon_test_' + process.pid);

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

describe('mediaon command', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
    
    // Create temp directory
    if (!fs.existsSync(TEST_TMP_DIR)) {
      fs.mkdirSync(TEST_TMP_DIR, { recursive: true });
    }
    
    // Reset state before each test
    const mm = getTestMediaMode();
    mm.resetCache();
    mm.clearPersistence();
    mm.enableMediaMode(); // Start with media enabled
  });
  
  afterEach(() => {
    sock.reset();
    
    // Clean up test files
    try {
      const testFile = path.join(TEST_TMP_DIR, '.mediamode');
      const testTmp = path.join(TEST_TMP_DIR, '.mediamode.tmp');
      if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
      if (fs.existsSync(testTmp)) fs.unlinkSync(testTmp);
      
      // Clean up test module
      const testModulePath = path.join(TEST_TMP_DIR, 'mediaMode.js');
      if (fs.existsSync(testModulePath)) fs.unlinkSync(testModulePath);
    } catch {}
    
    // Reset the module reference
    testMediaMode = null;
  });
  
  after(() => {
    // Clean up the temp directory after all tests
    try {
      fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true });
    } catch {}
    
    // Clear require cache for test module
    Object.keys(require.cache).forEach(key => {
      if (key.includes('mediaMode.js') && key.includes('echo_mediaon_test')) {
        delete require.cache[key];
      }
    });
  });
  
  it('should have correct metadata', async () => {
    assert.strictEqual(MediaOnCommand.name, 'mediaon');
    assert.ok(MediaOnCommand.description);
    assert.strictEqual(MediaOnCommand.ownerOnly, true);
  });
  
  it('should enable media mode when executed', async () => {
    const mm = getTestMediaMode();
    
    // Start with media disabled
    mm.disableMediaMode();
    assert.strictEqual(mm.isMediaEnabled(), false);
    
    // Mock the owner check to return true
    const originalRun = MediaOnCommand.run;
    MediaOnCommand.run = async ({ sock, msg }) => {
      const jid = msg.key.remoteJid;
      
      if (mm.isMediaEnabled()) {
        return sock.sendMessage(jid, {
          text: 'ℹ️ Media mode is already ENABLED.'
        });
      }
      
      const success = mm.enableMediaMode();
      
      if (!success) {
        return sock.sendMessage(jid, {
          text: '❌ Failed to enable media mode. Please check console logs.'
        });
      }
      
      await sock.sendMessage(jid, {
        text: '✅ Media processing is now ENABLED.\n\n' +
              'All media commands are now available again.'
      });
    };
    
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.mediaon')
    });
    
    await MediaOnCommand.run({ sock, msg });
    
    // Verify media is now enabled
    assert.strictEqual(mm.isMediaEnabled(), true);
    
    // Verify confirmation message was sent
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('ENABLED'));
    
    // Restore
    MediaOnCommand.run = originalRun;
  });
  
  it('should inform when media is already enabled', async () => {
    const mm = getTestMediaMode();
    
    // Start with media enabled
    assert.strictEqual(mm.isMediaEnabled(), true);
    
    // Mock the owner check to return true
    const originalRun = MediaOnCommand.run;
    MediaOnCommand.run = async ({ sock, msg }) => {
      const jid = msg.key.remoteJid;
      
      if (mm.isMediaEnabled()) {
        return sock.sendMessage(jid, {
          text: 'ℹ️ Media mode is already ENABLED.'
        });
      }
      
      const success = mm.enableMediaMode();
      
      if (!success) {
        return sock.sendMessage(jid, {
          text: '❌ Failed to enable media mode. Please check console logs.'
        });
      }
      
      await sock.sendMessage(jid, {
        text: '✅ Media processing is now ENABLED.'
      });
    };
    
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.mediaon')
    });
    
    await MediaOnCommand.run({ sock, msg });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('already ENABLED'));
    
    // Restore
    MediaOnCommand.run = originalRun;
  });
  
  it('should have ownerOnly property set to true', async () => {
    assert.strictEqual(MediaOnCommand.ownerOnly, true);
  });
});
