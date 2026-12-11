# Echo WhatsApp Bot - Command Inventory

## Overview

This document provides a comprehensive inventory of all commands in the Echo WhatsApp Bot after the cleanup implementation.

**Total Commands:** 50
**Removed Commands:** 6 (games.js, games/*, summary.js)

---

## Command Categories

### 1. Core Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.ping` | Check if bot is alive | None | None |
| `.help` | Show help menu | None | fs, path |
| `.say` | Echo a message | None | None |

### 2. Utility Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.calc` | Calculate math expressions | None | None |
| `.calcage` | Calculate age | None | None |
| `.qr` | Generate QR code | None | qrcode |
| `.uptime` | Show bot uptime | None | None |
| `.status` | Show bot status | None | os |
| `.stats` | Show chat statistics | Owner Only | messagestore |

### 3. Media Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.photo` | Resend one-time image | None | @whiskeysockets/baileys |
| `.video` | Resend one-time video | None | @whiskeysockets/baileys |
| `.voice` | Resend one-time voice | None | @whiskeysockets/baileys |
| `.sticker` | Create sticker | None | baileys, jimp, axios, form-data, fs, child_process |
| `.stickerbg` | Create sticker with background | None | baileys, fs, child_process |
| `.toimg` | Convert sticker to image | None | baileys, fs, child_process |
| `.pdf` | Convert images to PDF | None | pdf-lib, baileys, messagestore |

### 4. Audio/Video Processing
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.tts` | Text to speech | None | gtts, fs, path, crypto, child_process |
| `.song` | Download YouTube song | None | child_process, fs, path |
| `.yt` | Download YouTube video | None | yt-search, child_process, fs, path |
| `.fast` | Speed up audio | None | baileys, child_process, fs, path, crypto |
| `.slow` | Slow down audio | None | baileys, child_process, fs, path, crypto |
| `.nightcore` | Nightcore effect | None | baileys, child_process, fs, path, crypto |
| `.reverb` | Add reverb | None | baileys, child_process, fs, path, crypto |
| `.reverse` | Reverse audio | None | baileys, child_process, fs, path, crypto |
| `.pitchhigh` | Increase pitch | None | baileys, child_process, fs, path, crypto |
| `.pitchlow` | Decrease pitch | None | baileys, child_process, fs, path, crypto |
| `.bass` | Boost bass | None | baileys, child_process, fs, path, crypto |
| `.trim` | Trim audio | None | baileys, child_process, fs, path, crypto |

### 5. Image Processing
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.blur` | Blur image | None | baileys, fs, path, crypto, child_process |
| `.grayscale` | Convert to grayscale | None | baileys, fs, path, crypto, child_process |
| `.resize` | Resize image | None | baileys, fs, path, crypto, child_process |
| `.background` | Remove background | None | axios, form-data, fs, path, baileys |

### 6. Group Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.tagadmins` | Tag all admins | Group Only | None |
| `.tagall` | Tag all members | Group Only | None |

### 7. Information Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.define` | Word definition | None | axios |
| `.quote` | Random quote | None | axios |
| `.getpfp` | Get profile picture | None | baileys |
| `.getlink` | Get YouTube link | None | yt-search |
| `.ss` | Screenshot website | None | puppeteer-core, child_process, fs, path, os |
| `.changelog` | Show commit history | None | @octokit/rest, config |

### 8. AI Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.askbot` | Ask AI a question | None | @google/generative-ai, config, settings, memory, cooldown |
| `.story` | Fetch WhatsApp story | None | config, statusStore, baileys, fs, path |

### 9. Owner Commands
| Command | Description | Permissions | Dependencies |
|---------|-------------|-------------|--------------|
| `.stop` | Stop the bot | Owner Only | child_process |
| `.restart` | Restart the bot | Owner Only | None |
| `.setname` | Set bot name | Owner Only | fs, autovoice |
| `.setprefix` | Set command prefix | Owner Only | fs, autovoice |
| `.autovoice` | Toggle autovoice | Owner Only | config |
| `.resetcooldown` | Reset cooldown | Owner Only | fs |
| `.resetmemory` | Reset memory | Owner Only | fs |

---

## External Dependencies

### Core Libraries
- `@whiskeysockets/baileys` - WhatsApp Web library
- `@google/generative-ai` - Google Gemini AI
- `axios` - HTTP requests
- `puppeteer-core` - Browser automation
- `fluent-ffmpeg` - FFmpeg wrapper
- `gtts` - Google Text-to-Speech
- `pdf-lib` - PDF generation
- `jimp` - Image processing
- `sharp` - Image processing (alternative)
- `yt-search` - YouTube search
- `@octokit/rest` - GitHub API
- `qrcode` - QR code generation
- `qrcode-terminal` - Terminal QR code
- `form-data` - Form data handling

### Configuration
- `config.js` - Bot configuration
- `settings.json` - Runtime settings
- `.env` - Environment variables

### Helper Modules
- `helper_commands/settings.js` - Bot settings
- `helper_commands/cooldown.js` - Rate limiting
- `helper_commands/memory.js` - Conversation memory
- `helper_commands/statusStore.js` - Status message storage
- `messagestore.js` - Message storage
- `utils/maybeAutoVoice.js` - Auto voice generation

---

## Socket Methods Used

The bot uses the following WhatsApp socket methods:

1. **`sendMessage(jid, content, options)`** - Send messages
2. **`groupMetadata(jid)`** - Get group information
3. **`profilePictureUrl(jid, type)`** - Get profile picture URL
4. **`getName(jid)`** - Get user/participant name
5. **`downloadMediaMessage(mediaMsg, type, options, extra)`** - Download media
6. **`downloadContentFromMessage(message, type)`** - Download content
7. **`signalRepository.lidMapping.getPNForLID(lid)`** - Convert LID to phone number

---

## Message Types

The bot handles the following message types:

- `conversation` - Plain text messages
- `extendedTextMessage` - Messages with context/quoted messages
- `imageMessage` - Image messages
- `videoMessage` - Video messages
- `audioMessage` - Audio messages
- `stickerMessage` - Sticker messages
- `documentMessage` - Document messages
- `ephemeralMessage` - One-time view messages

---

## Removed Commands

The following commands were removed during cleanup:

1. **Games**
   - `.games` - List available games
   - `.trivia` - Start trivia game
   - `.answer` - Answer trivia question
   - `.triviastats` - Show trivia leaderboard
   - `.triviastop` - Stop trivia game

2. **Summary**
   - `.summary` - Summarize conversation

---

## Removed Dependencies

- `@elevenlabs/elevenlabs-js` - ElevenLabs TTS (replaced with Google TTS)

---

## Testing Status

### Tested Commands (10 test files, 50 tests)
- [x] ping.test.js (4 tests)
- [x] calc.test.js (9 tests)
- [x] say.test.js (5 tests)
- [x] stop.test.js (4 tests)
- [x] restart.test.js (3 tests)
- [x] uptime.test.js (4 tests)
- [x] help.test.js (3 tests)
- [x] stats.test.js (3 tests)
- [x] photo.test.js (4 tests)
- [x] handleMessage.test.js (11 tests)

### Commands Needing Tests
The following commands have not been tested yet:
- autovoice
- background
- bass
- blur
- define
- fast
- getlink
- getpfp
- grayscale
- intro
- nightcore
- pdf
- pitchhigh
- pitchlow
- qr
- reverb
- reverse
- resize
- setname
- setprefix
- slow
- song
- ss
- status
- sticker
- stickerbg
- story
- tagadmins
- tagall
- toimg
- trim
- voice
- yt

---

## Notes

1. **Mock Socket**: A comprehensive mock WhatsApp socket has been created that implements all methods used by the bot commands.

2. **Test Fixtures**: Message fixtures are available for creating test messages of various types.

3. **External API Mocking**: Tests that require external APIs (Gemini, YouTube, etc.) need to mock these services to avoid real network requests.

4. **File System**: Commands that create/modify files need temporary directories and cleanup in tests.

5. **Dependencies**: All external dependencies are properly installed and available.

6. **Cleanup**: All cleanup objectives have been completed (games removed, summary removed, ElevenLabs removed, Google TTS preserved).
