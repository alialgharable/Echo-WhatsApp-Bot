# Echo WhatsApp Bot - Automated Testing System

## Overview

This directory contains a comprehensive automated testing system for the Echo WhatsApp Bot. The system allows testing all commands without requiring a real WhatsApp connection, QR code scanning, or external API credentials.

## Structure

```
tests/
├── README.md              # This file
├── INVENTORY.md          # Complete command inventory
├── runner.js             # Test runner
├── fixtures/             # Test fixtures (to be created)
├── mocks/
│   └── mockSocket.js     # Mock WhatsApp socket
├── commands/             # Command tests
│   ├── calc.test.js
│   ├── help.test.js
│   ├── ping.test.js
│   ├── restart.test.js
│   ├── say.test.js
│   ├── stats.test.js
│   ├── stop.test.js
│   └── uptime.test.js
└── handlers/
    └── handleMessage.test.js
```

## Running Tests

### Using npm

```bash
npm test
```

### Directly

```bash
node tests/runner.js
```

### With watch mode

```bash
npm run test:watch
```

## Test Runner Features

- Runs all `.test.js` files in `tests/commands/`, `tests/handlers/`, and `tests/utils/`
- Aggregates results from all test files
- Generates a comprehensive report with:
  - Total tests
  - Passed tests
  - Failed tests
  - Skipped tests
  - Total duration
  - Detailed failure information
- Returns non-zero exit code on failure

## Mock Socket

The `mocks/mockSocket.js` file provides a complete mock of the WhatsApp socket with the following features:

### Mock Methods

- `sendMessage(jid, content, options)` - Records sent messages
- `groupMetadata(jid)` - Returns mock group metadata
- `profilePictureUrl(jid, type)` - Returns mock profile picture URLs
- `getName(jid)` - Returns mock user names
- `downloadMediaMessage(mediaMsg, type, options, extra)` - Returns test buffers
- `downloadContentFromMessage(message, type)` - Returns test streams

### Message Tracking

- `getLastMessage()` - Get the last sent message
- `getAllMessages()` - Get all sent messages
- `getMessagesTo(jid)` - Get messages sent to a specific JID
- `hasMessageWithText(text)` - Check if a message with text was sent
- `hasMessageWithType(type)` - Check if a message with type was sent

### Fixture Creators

- `createMockMessage(overrides)` - Create a mock message object
- `createMockQuotedMessage(content)` - Create a mock quoted message
- `createMockExtendedTextMessage(text, quoted)` - Create a mock extended text message
- `createMockImageMessage()` - Create a mock image message
- `createMockVideoMessage()` - Create a mock video message
- `createMockAudioMessage()` - Create a mock audio message
- `createMockStickerMessage()` - Create a mock sticker message
- `createMockDocumentMessage()` - Create a mock document message

## Creating New Tests

### Basic Test Structure

```javascript
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { MockWASocket, createMockMessage, createMockExtendedTextMessage } = require('../mocks/mockSocket');

const MyCommand = require('../../commands/mycommand');

describe('mycommand', () => {
  it('should do something', async () => {
    const sock = new MockWASocket();
    const msg = createMockMessage({
      message: createMockExtendedTextMessage('.mycommand arg1 arg2')
    });
    
    await MyCommand.run({ sock, msg, args: ['arg1', 'arg2'] });
    
    const sentMsg = sock.getLastMessage();
    assert.ok(sentMsg.content.text.includes('expected text'));
  });
});
```

### Testing with Quoted Messages

```javascript
const { createMockImageMessage } = require('../mocks/mockSocket');

it('should handle quoted images', async () => {
  const sock = new MockWASocket();
  const quotedMsg = createMockImageMessage();
  const msg = createMockMessage({
    message: createMockExtendedTextMessage('.photo', quotedMsg)
  });
  
  await PhotoCommand.run({ sock, msg });
  
  assert.ok(sock.hasMessageWithType('image'));
});
```

### Mocking External Dependencies

For commands that use external services, mock the dependencies:

```javascript
// Mock messagestore
const Module = require('module');
const originalRequire = Module.prototype.require;

beforeEach(() => {
  Module.prototype.require = function(id) {
    if (id.includes('messagestore')) {
      return {
        getLastMessages: () => [/* mock data */]
      };
    }
    return originalRequire.apply(this, arguments);
  };
});

afterEach(() => {
  Module.prototype.require = originalRequire;
});
```

## Test Categories

### 1. Simple Commands
Commands that don't require external APIs or file operations:
- ping
- say
- calc
- uptime
- help

### 2. Permission Commands
Commands with owner/group restrictions:
- stop
- restart
- setname
- setprefix
- stats
- tagadmins
- tagall

### 3. Media Commands
Commands that handle media:
- photo
- video
- voice
- sticker
- stickerbg
- toimg
- pdf

### 4. Audio Processing
Commands that process audio:
- tts
- fast
- slow
- nightcore
- reverb
- reverse
- pitchhigh
- pitchlow
- bass
- trim
- song
- yt

### 5. Image Processing
Commands that process images:
- blur
- grayscale
- resize
- background

### 6. External API Commands
Commands that use external APIs:
- define
- quote
- getlink
- ss
- getpfp
- changelog
- askbot
- story

## Test Coverage

### Current Coverage
- **10 test files** created
- **50 tests** implemented
- **8 commands** fully tested
- **1 handler** tested

### Coverage by Category

| Category | Tested | Total | Coverage |
|----------|--------|-------|----------|
| Simple | 4 | 5 | 80% |
| Permission | 3 | 8 | 37.5% |
| Media | 1 | 7 | 14.3% |
| Audio | 0 | 11 | 0% |
| Image | 0 | 4 | 0% |
| External API | 1 | 7 | 14.3% |
| Handlers | 1 | 1 | 100% |

## Testing Guidelines

### Do's
1. ✅ Test actual behavior, not just that functions exist
2. ✅ Test error cases and edge cases
3. ✅ Test permission checks
4. ✅ Use mocks for external dependencies
5. ✅ Clean up temporary files after tests
6. ✅ Make tests independent and repeatable
7. ✅ Use descriptive test names

### Don'ts
1. ❌ Don't make real WhatsApp connections
2. ❌ Don't scan QR codes
3. ❌ Don't use real API credentials
4. ❌ Don't send real messages
5. ❌ Don't modify production files
6. ❌ Don't rely on test execution order

## Mocking Strategies

### 1. WhatsApp Socket
Use the provided `MockWASocket` class. It automatically tracks all sent messages.

### 2. External APIs
Mock the require calls for external modules:

```javascript
const Module = require('module');
const original = Module.prototype.require;

Module.prototype.require = function(id) {
  if (id === 'some-module') {
    return { mockMethod: () => 'mock response' };
  }
  return original.apply(this, arguments);
};
```

### 3. File System
Use temporary directories and clean up after tests:

```javascript
const fs = require('fs');
const path = require('path');

const tempDir = path.join(__dirname, 'temp');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir);
}

after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});
```

## Report Format

The test runner generates the following report:

```
======================================================================
TEST REPORT
======================================================================
Files:    10
Total:    50
Passed:   50
Failed:   0
Skipped:  0
Duration: 2123ms
======================================================================

✅ All tests passed!
```

If there are failures:

```
======================================================================
TEST REPORT
======================================================================
Files:    10
Total:    50
Passed:   49
Failed:   1
Skipped:  0
Duration: 2123ms
======================================================================

FAILURES:
----------------------------------------------------------------------

1. Test 1: some command
   Error: AssertionError: expected true, got false

======================================================================

❌ Some tests failed.
```

## Future Work

1. Create tests for all remaining commands
2. Add integration tests for command chains
3. Add end-to-end tests with mock WhatsApp server
4. Add performance tests
5. Add security tests
6. Create test fixtures for various media types
7. Add snapshot testing for help text and other static responses

## Files Modified

### Production Files
- `package.json` - Added test scripts

### Test Files Created
- `tests/runner.js` - Test runner
- `tests/mocks/mockSocket.js` - Mock WhatsApp socket
- `tests/commands/ping.test.js`
- `tests/commands/calc.test.js`
- `tests/commands/say.test.js`
- `tests/commands/stop.test.js`
- `tests/commands/restart.test.js`
- `tests/commands/uptime.test.js`
- `tests/commands/help.test.js`
- `tests/commands/stats.test.js`
- `tests/commands/photo.test.js`
- `tests/handlers/handleMessage.test.js`
- `tests/INVENTORY.md` - Command inventory
- `tests/README.md` - This file

### Files Fixed
- Created symlink for yt-search: `node_modules/yt-search/index.js` -> `dist/yt-search.min.js`

## Verification

All tests pass:
```bash
$ node tests/runner.js

🧪 Running 10 test file(s):

   ✓ tests/commands/calc.test.js
   ✓ tests/commands/help.test.js
   ✓ tests/commands/ping.test.js
   ✓ tests/commands/photo.test.js
   ✓ tests/commands/restart.test.js
   ✓ tests/commands/say.test.js
   ✓ tests/commands/stats.test.js
   ✓ tests/commands/stop.test.js
   ✓ tests/commands/uptime.test.js
   ✓ tests/handlers/handleMessage.test.js

======================================================================
TEST REPORT
======================================================================
Files:    10
Total:    50
Passed:   50
Failed:   0
Skipped:  0
Duration: 2123ms
======================================================================

✅ All tests passed!
```

No real WhatsApp connection required:
```bash
$ npm ls
# All dependencies resolved
```
