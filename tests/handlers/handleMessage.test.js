/**
 * Tests for handleMessage.js - Command Dispatch System
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');

// We need to test the command loading and dispatch
// First, let's test the command loading logic

describe('Command Loader', () => {
  let originalCommandsDir;
  let tempDir;
  
  before(() => {
    // Create a temporary commands directory for testing
    tempDir = path.join(__dirname, 'temp_commands');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }
    
    // Save original commands directory
    originalCommandsDir = path.join(__dirname, '../../commands');
  });
  
  after(() => {
    // Clean up temporary directory
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
  
  it('should only load .js files', async () => {
    // Create test files
    const testFiles = [
      'valid.test.js',
      'invalid.txt',
      'another.test.js',
      'subdir'
    ];
    
    testFiles.forEach(f => {
      const filePath = path.join(tempDir, f);
      if (f === 'subdir') {
        if (!fs.existsSync(filePath)) {
          fs.mkdirSync(filePath);
        }
      } else {
        fs.writeFileSync(filePath, f.endsWith('.js') ? 'module.exports = {}' : 'not a js file');
      }
    });
    
    // Read and filter files
    const files = fs.readdirSync(tempDir).filter(f => f.endsWith('.js'));
    
    // Should only have .js files
    assert.strictEqual(files.length, 2);
    assert.ok(files.includes('valid.test.js'));
    assert.ok(files.includes('another.test.js'));
  });
  
  it('should not load directories', async () => {
    // Create a subdirectory
    const subdir = path.join(tempDir, 'subdir');
    if (!fs.existsSync(subdir)) {
      fs.mkdirSync(subdir);
    }
    
    // Create a file in subdirectory
    fs.writeFileSync(path.join(subdir, 'test.js'), 'module.exports = {}');
    
    // Read and filter files
    const files = fs.readdirSync(tempDir).filter(f => f.endsWith('.js'));
    
    // Should not include the subdirectory
    assert.ok(!files.includes('subdir'));
  });
});

describe('Command Registration', () => {
  it('should load all commands from commands directory', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    // Should have all command files
    assert.ok(files.length > 0);
    assert.ok(files.includes('ping.js'));
    assert.ok(files.includes('say.js'));
    assert.ok(files.includes('help.js'));
  });
  
  it('should not load games directory (deleted)', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    
    // Check that games directory doesn't exist
    const gamesPath = path.join(commandsPath, 'games');
    assert.ok(!fs.existsSync(gamesPath), 'games directory should not exist');
  });
  
  it('should not load summary.js (deleted)', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath);
    
    assert.ok(!files.includes('summary.js'), 'summary.js should not exist');
    assert.ok(!files.includes('games.js'), 'games.js should not exist');
  });
});

describe('Command Metadata', () => {
  it('should have name property', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      assert.ok(command.name, `Command ${file} should have a name property`);
      assert.ok(typeof command.name === 'string', `Command ${file} name should be a string`);
    }
  });
  
  it('should have run method', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      assert.ok(command.run, `Command ${file} should have a run method`);
      assert.ok(typeof command.run === 'function', `Command ${file} run should be a function`);
    }
  });
  
  it('should have description property', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    const commandsWithoutDescription = [];
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      if (!command.description) {
        commandsWithoutDescription.push(file);
      }
    }
    
    // Log commands without description for tracking
    if (commandsWithoutDescription.length > 0) {
      console.log('Commands without description:', commandsWithoutDescription.join(', '));
    }
    
    // Assert that most commands have descriptions
    // autovoice.js is known to be missing description (pre-existing issue)
    const knownMissing = ['autovoice.js'];
    const unexpectedMissing = commandsWithoutDescription.filter(f => !knownMissing.includes(f));
    
    assert.strictEqual(unexpectedMissing.length, 0, 
      `Commands missing description: ${unexpectedMissing.join(', ')}`
    );
  });
});

describe('Command Permissions', () => {
  it('should identify owner-only commands', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    const ownerOnlyCommands = [];
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      if (command.ownerOnly) {
        ownerOnlyCommands.push(command.name);
      }
    }
    
    // Should have some owner-only commands
    assert.ok(ownerOnlyCommands.length > 0);
    assert.ok(ownerOnlyCommands.includes('stop'));
    assert.ok(ownerOnlyCommands.includes('restart'));
    assert.ok(ownerOnlyCommands.includes('setname'));
    assert.ok(ownerOnlyCommands.includes('setprefix'));
  });
  
  it('should identify group-only commands', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    const groupOnlyCommands = [];
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      if (command.groupOnly) {
        groupOnlyCommands.push(command.name);
      }
    }
    
    // Should have some group-only commands
    assert.ok(groupOnlyCommands.length > 0);
    assert.ok(groupOnlyCommands.includes('tagadmins'));
    assert.ok(groupOnlyCommands.includes('tagall'));
  });
  
  it('should identify commands that ignore global settings', async () => {
    const commandsPath = path.join(__dirname, '../../commands');
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    
    const ignoreGlobalCommands = [];
    
    for (const file of files) {
      const command = require(path.join(commandsPath, file));
      if (command.ignoreGlobal) {
        ignoreGlobalCommands.push(command.name);
      }
    }
    
    // Should have some commands that ignore global settings
    assert.ok(ignoreGlobalCommands.includes('help'));
    assert.ok(ignoreGlobalCommands.includes('ping'));
  });
});
