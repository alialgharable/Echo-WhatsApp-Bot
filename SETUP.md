# Echo — Local Setup (Windows)

This guide gets Echo running on a Windows PC. Commands are for **PowerShell**,
run from the project folder (`D:\VS code projects\Echo-WhatsApp-Bot`).

---

## 1. Requirements

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | **20 or newer** (22 LTS recommended) | Everything. `wa-sound-sticker` needs Node ≥ 20 and the Baileys build in use loads as an ES module, which requires a recent Node. |
| FFmpeg + FFprobe | any recent build | `.soundsticker`, video `.sticker`, `.tts`, voice effects (`.bass`, `.slow`, `.reverb`, ...), auto-voice |
| yt-dlp | latest | `.yt` only |

Check what you have:

```powershell
node -v
ffmpeg -version
ffprobe -version
```

### Installing FFmpeg

Pick **one** option:

- **winget (adds FFmpeg to PATH):**
  ```powershell
  winget install --id Gyan.FFmpeg -e
  ```
  Close and reopen the terminal afterwards so the new PATH is picked up.
- **Project `bin` folder:** download a Windows build (e.g. from <https://www.gyan.dev/ffmpeg/builds/>),
  and copy `ffmpeg.exe` and `ffprobe.exe` into `bin\` inside the project. Echo finds them there
  automatically (`bin/*.exe` is git-ignored).
- **Anywhere else:** set `FFMPEG_PATH` and `FFPROBE_PATH` in `.env` to the full paths of the two files.

## 2. Install dependencies

```powershell
npm install
```

## 3. Create and fill in `.env`

A `.env` file with empty values is already in the project. If it is missing, recreate it from the template:

```powershell
Copy-Item .env.example .env
```

Open it:

```powershell
notepad .env
```

| Variable | Required? | What it does | Where to get it |
| --- | --- | --- | --- |
| `OWNERS` | Recommended | Numbers allowed to run owner-only commands (`.mediaon`, `.mediaoff`, `.stop`, `.restart`, `.setprefix`, `.setname`, `.autovoice`, ...). The account the bot is logged in as is always an owner. | Your WhatsApp number(s) |
| `GEMINI_API_KEY` | Optional | Enables the AI commands: `.ask<botname>` (`.askecho` by default), `.transcribe`, `.explain`, `.translate`, `.write` and `.summarize`. Without it they reply that AI is not configured. | <https://aistudio.google.com/app/apikey> |
| `GEMINI_MODEL` | Optional | Gemini model used by all AI commands (default `gemini-2.5-flash-lite`). Change it if Google retires that model. | <https://ai.google.dev/gemini-api/docs/models> |
| `REMOVE_BG_API_KEY` | Optional | Enables `.background` (remove an image's background) and `.sticker nobg`. Without it both reply that background removal is not configured; plain `.sticker` works locally. | <https://www.remove.bg/api> → *API Keys* |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Optional | Full paths to `ffmpeg.exe` / `ffprobe.exe` if they are not on PATH or in `bin\`. | — |

### Owner number format

- Country code + number, **digits only**, no spaces needed: Lebanon `+961 70 123 456` → `96170123456`.
- `+`, spaces, dashes and a leading `00` are tolerated and stripped.
- Several owners: separate with commas — `OWNERS=96170123456,447911123456`.
- Invalid entries (letters, too short/long) stop the bot at startup with a clear message, so a typo can't silently lock you out of owner commands.

`.env` is git-ignored and must never be committed. At startup Echo prints only whether each key is
*configured* or *not set* — never the values.

## 4. Start the bot

Foreground (simplest; stop with **Ctrl+C**):

```powershell
node index.js
```

Background with pm2 (the project's `npm start`; shows the logs, press **Ctrl+C** to leave the log view — the bot keeps running):

```powershell
npm start
```

On startup you should see the configuration summary, `ffmpeg found` / `ffprobe found`, `Sound sticker codec initialized`, then `WhatsApp connected successfully`.

## 5. Linking WhatsApp (QR code)

Echo stores its session in the `auth\` folder and reuses it on every start, so a QR code only appears
when there is no valid session. When it appears: on your phone open **WhatsApp → Settings → Linked devices → Link a device**
and scan the code in the terminal. A short "restart required" reconnect right after scanning is normal.

If WhatsApp logs the device out (status 401), Echo stops reconnecting and leaves `auth\` untouched.
To link again: stop Echo, rename the folder (e.g. `Rename-Item auth auth.old`), and start Echo again.

Only run **one** Echo instance per WhatsApp session. If a second instance takes over (status 440),
the first one stops instead of fighting for the connection.

## 6. Stop and restart

| Situation | Stop | Restart |
| --- | --- | --- |
| Started with `node index.js` | Ctrl+C | `node index.js` |
| Started with `npm start` (pm2) | `npm run stop` | `npx pm2 restart whatsapp-bot` |
| From WhatsApp (owner) | `.stop` | `.restart` |

See running pm2 processes with `npx pm2 list`, logs with `npx pm2 logs whatsapp-bot`.

## 7. Diagnosing FFmpeg / FFprobe

1. Look at the startup lines: `✅ ffprobe found (...)` or `⚠️ ffprobe not found (ENOENT)`.
2. Check from the same terminal: `ffprobe -version`. If it fails, FFmpeg is not on PATH for this shell
   (reopen the terminal after installing, or use `bin\` / `FFPROBE_PATH`).
3. Check a specific video:
   ```powershell
   ffprobe -v error -show_entries stream=codec_type:format=duration -of json "C:\path\to\video.mp4"
   ```
   A video with sound lists a stream with `"codec_type": "audio"`.
4. `.soundsticker` logs one diagnostic line per attempt, e.g.
   `[soundsticker] probe: 812345 bytes, mimetype=video/mp4, gif=false, format=mov,mp4,..., video streams=1, audio streams=1, duration=4.53s`
   (sizes and stream counts only — never media content).

The bot's replies distinguish the cases: *FFmpeg/FFprobe is not installed*, *this video has no audio*,
*video could not be read (corrupted/unsupported)*, *too long*, and *could not download*.

## Command reactions

Every command reacts to the message that ran it (not to a message it replies to):

- ⏳ while it is still working (shown only if it takes longer than about a second; `.transcribe` shows 🎧 instead),
- ✅ when it finished,
- ❌ when it failed, was refused (owner-only, media off, View Once, group-only) or was used incorrectly.

`.stop` and `.restart` react ✅ first because they end the process. Unknown commands and normal messages get no reaction.

## 8. Media commands

Reply to a message with the command. View Once media is always refused.

| Command | What it does | Limits |
| --- | --- | --- |
| `.transcribe` | Voice note / audio / video → text (Gemini, needs `GEMINI_API_KEY`) | 10 min, 25 MB, one request per user every 15 s |
| `.convert <format>` | Audio: `mp3`, `voice`, `ogg`, `wav`, `m4a` · Video: `mp4`, `gif` · Image: `jpg`, `png`, `webp` | 50 MB input; mp4/gif inputs ≤ 3 min (gif keeps the first 15 s); wav ≤ 5 min |
| `.toaudio [voice]` | Extract a video's audio as MP3 (or as a voice note) | as `.convert mp3` |
| `.qr <text>` | QR code from text or a link, or reply to a message with `.qr` | about 2,300 characters |
| `.sticker [crop] [nobg] [Pack \| Author]` | Image, GIF, video (first 6 s) or image/video file → sticker with pack metadata. `crop` fills the square, `nobg` removes the background (needs `REMOVE_BG_API_KEY`) | 30 MB input |

### AI text commands

Reply to a message, or write the text after the command. Needs `GEMINI_API_KEY`. Each user can run AI commands
once every 5 seconds and 6 times a minute. Only text you reply to or paste is sent to Gemini; chat history is not.

| Command | What it does | Limit |
| --- | --- | --- |
| `.explain` | Explains a message in simple words, keeping its meaning | 6,000 characters |
| `.translate [to] <language>` | Translates and names the detected source language (`.translate fr`, `.translate arabic hello`, `.translate to Tagalog ...`); default target English | 5,000 characters |
| `.write <fix\|improve\|rewrite\|shorten\|expand> [tone]` | Writing assistant; tones: formal, casual, friendly, professional, polite, confident, persuasive, funny, simple, warm. `.write formal ...` rewrites in that tone | 5,000 characters |
| `.summarize [short\|bullets\|detailed]` | Summarises a long message (default: key points) | 200 – 20,000 characters |

### Group features

Settings are stored per group in `data/groups.json`; owner AFK data in `data/afk.json` and
`data/afk-messages.json`. These files are git-ignored. If one is ever corrupted, Echo keeps it as
`<name>.corrupt-<time>` and starts that file from defaults instead of overwriting it.

**Everyone**

| Command | What it does |
| --- | --- |
| `.poll Question? A, B, C` | Native WhatsApp poll, single choice. The question ends at the first `?` (or the first comma if there is no `?`); options are separated by commas. 2–12 options, no duplicates (case-insensitive), question ≤ 255 and options ≤ 100 characters. |
| `.pollmulti Question? A, B, C` | Same, but voters can pick several options. |

**Bot owner only** (numbers in `OWNERS` and the bot's own account; group admins cannot change Echo's settings)

Inside a group, settings apply to that group. From a private chat, put the group first: send `.groups`
to see the numbered list, then e.g. `.welcome #2 on` (a full group ID like `120363…@g.us` also works).

| Command | What it does |
| --- | --- |
| `.groups` | List Echo's groups with numbers |
| `.welcome [#group] on\|off`, `.goodbye [#group] on\|off` | Turn welcome / goodbye messages on or off (off by default) |
| `.setwelcome [#group] <message>`, `.setgoodbye [#group] <message>` | Custom text, line breaks kept, max 1000 characters. `@user` mentions the member, `@group` is the group name |
| `.antilink [#group] on\|off\|status` | Link moderation for the group (off by default) |
| `.antilink [#group] allow <domain>` / `remove <domain>` | Allowed domains; `youtube.com` also allows `www.youtube.com`, `m.youtube.com` but never `youtube.com.fake.example` |
| `.antilink [#group] action delete\|warn` | `delete` removes the message (Echo must be a group admin; otherwise it says so) and `warn` only warns |
| `.antilink [#group] exempt <number or @mention>` / `unexempt …` | Extra people who may post links. The owner, group admins and Echo itself are always exempt |

**Primary owner only** (the first number in `OWNERS`)

| Command | What it does |
| --- | --- |
| `.afk [reason]` / `.afk off` | Mark yourself away / back. While away, a group message that mentions you gets your reason as a reply (once per message), and people who message the bot privately get it once per AFK session. AFK only ends with `.afk off` |
| `.afkadd <message>`, `.afklist`, `.afk<number>` | Save reusable AFK messages, list them, and activate one (e.g. `.afk2`) |

Anti-link limits: links are found in message text and captions; shortened links (bit.ly, …) are judged by
their own domain because Echo never opens links to find where they redirect (that would let anyone make
the bot fetch arbitrary URLs). Allow a shortener's domain only if you trust everything behind it.

## 9. Testing `.photo` and `.soundsticker` in WhatsApp

Automated tests (`npm test`) use a mock WhatsApp socket and do not prove the real WhatsApp flow.
After starting the bot, check these by hand in a chat with the bot:

**`.photo`**
1. Send a normal photo, reply to it with `.photo` → the bot resends it as an image captioned "🖼️ Resent image".
2. Reply to a **View Once** photo with `.photo` → the bot explains View Once media is not supported and sends nothing else.
3. Reply to a text message with `.photo` → "Reply to an image with `.photo`".
4. Run `.mediaoff` (owner), then `.photo` on a photo → blocked message; `.mediaon` to re-enable.

**`.soundsticker`** (needs FFmpeg)
1. Send a short video **with sound** (≤ 6 s), reply with `.soundsticker` → one sound sticker arrives; tap it to hear the audio (check on Android and iOS if possible).
2. Reply to a GIF or a muted video → "This video has no audio" (GIFs say so explicitly).
3. Reply to a video longer than 6 s → "Video is too long".
4. Temporarily set `FFPROBE_PATH=C:\nope\ffprobe.exe` in `.env`, restart, try again → "FFmpeg/FFprobe is not installed" (not "no audio"). Remove the line afterwards.

## 10. Running the automated tests

```powershell
npm test
```

## Removed features

The game commands, the ElevenLabs integration, `.summary` and `.changelog` (with its GitHub token setting) were removed on purpose. Google TTS (`.tts`),
the intro voice and auto-voice remain.
