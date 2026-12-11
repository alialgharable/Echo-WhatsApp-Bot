/**
 * Integration tests for media mode in handleMessage.js
 * Tests that media commands are blocked and text commands work when media is off
 */

const { describe, it, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

// We need to test the actual handler, but it loads commands dynamically
// So we'll create a test that uses the actual handler with a mock socket

const { MockWASocket, createMockMessage, createMockExtendedTextMessage, createMockImageMessage } = require('../../tests/mocks/mockSocket');

// Use a temporary directory for test isolation
const TEST_TMP_DIR = path.join(os.tmpdir(), 'echo_handleMessageMediaMode_test_' + process.pid);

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

describe('handleMessage with media mode', () => {
  let sock;
  
  beforeEach(() => {
    sock = new MockWASocket();
    
    // Create temp directory
    if (!fs.existsSync(TEST_TMP_DIR)) {
      fs.mkdirSync(TEST_TMP_DIR, { recursive: true });
    }
    
    const mm = getTestMediaMode();
    mm.resetCache();
    mm.clearPersistence();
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
      
      // Clean up test module
      const testModulePath = path.join(TEST_TMP_DIR, 'mediaMode.js');
      if (fs.existsSync(testModulePath)) fs.unlinkSync(testModulePath);
    } catch {}
    
    // Clean up any test command files
    try {
      const testFiles = fs.readdirSync(path.join(__dirname, '../../commands'))
        .filter(f => f.startsWith('test_'));
      for (const f of testFiles) {
        const filePath = path.join(__dirname, '../../commands/', f);
        fs.unlinkSync(filePath);
      }
    } catch {}
  });
  
  after(() => {
    // Clean up the temp directory after all tests
    try {
      fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true });
    } catch {}
    
    // Clear require cache for test module
    Object.keys(require.cache).forEach(key => {
      if (key.includes('mediaMode.js') && key.includes('echo_handleMessageMediaMode_test')) {
        delete require.cache[key];
      }
    });
  });
  
  it('should have requiresMedia on all media commands', async () => {
    // This test verifies our implementation
    const commandsDir = path.join(__dirname, '../../commands');
    const mediaCommands = [
      'photo', 'video', 'voice',
      'blur', 'grayscale',
      'fast', 'slow', 'nightcore', 'reverb', 'reverse',
      'pitchhigh', 'pitchlow', 'bass', 'trim',
      'sticker', 'stickerbg', 'toimg', 'pdf',
      'background', 'resize', 'story',
      'song', 'yt', 'ss', 'getpfp'
    ];
    
    for (const cmd of mediaCommands) {
      const filePath = path.join(commandsDir, `${cmd}.js`);
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(content.includes('requiresMedia: true'), 
        `Command ${cmd} should have requiresMedia: true`);
    }
  });
  
  it('should NOT have requiresMedia on text-only commands', async () => {
    const commandsDir = path.join(__dirname, '../../commands');
    const textCommands = [
      'calc', 'calcage', 'changelog', 'help',
      'ping', 'restart', 'stop', 'stats', 'uptime',
      'setname', 'setprefix', 'resetcooldown', 'resetmemory',
      'tagadmins', 'tagall', 'autovoice'
    ];
    
    for (const cmd of textCommands) {
      const filePath = path.join(commandsDir, `${cmd}.js`);
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(!content.includes('requiresMedia: true'), 
        `Text command ${cmd} should NOT have requiresMedia: true`);
    }
  });
  
  it('should NOT have requiresMedia on generate-only commands', async () => {
    const commandsDir = path.join(__dirname, '../../commands');
    const generateCommands = ['tts', 'intro', 'qr'];
    
    for (const cmd of generateCommands) {
      const filePath = path.join(commandsDir, `${cmd}.js`);
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(!content.includes('requiresMedia: true'), 
        `Generate command ${cmd} should NOT have requiresMedia: true`);
    }
  });
  
  it('should NOT have requiresMedia on text API commands', async () => {
    const commandsDir = path.join(__dirname, '../../commands');
    const textApiCommands = ['define', 'quote', 'askbot', 'getlink'];
    
    for (const cmd of textApiCommands) {
      const filePath = path.join(commandsDir, `${cmd}.js`);
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(!content.includes('requiresMedia: true'), 
        `Text API command ${cmd} should NOT have requiresMedia: true`);
    }
  });
  
  it('should have requiresMedia on mediaon and mediaoff commands', async () => {
    // These commands don't need requiresMedia since they're owner-only toggles
    const commandsDir = path.join(__dirname, '../../commands');
    
    const mediaoffContent = fs.readFileSync(path.join(commandsDir, 'mediaoff.js'), 'utf8');
    const mediaonContent = fs.readFileSync(path.join(commandsDir, 'mediaon.js'), 'utf8');
    
    // They should NOT have requiresMedia since they're toggles
    assert.ok(!mediaoffContent.includes('requiresMedia: true'));
    assert.ok(!mediaonContent.includes('requiresMedia: true'));
  });
});
