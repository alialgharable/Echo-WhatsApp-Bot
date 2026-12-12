const fs = require("fs");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const config = require("../config");
const { handleGeminiError } = require("../helper_commands/memory");
const { getQuotedMedia, downloadQuotedMedia, createTempWorkspace, MediaError, toNumber } = require("../utils/mediaFiles");
const { probeMedia, checkBinary, FfprobeUnavailableError, InvalidMediaError } = require("../utils/ffmpeg");
const { transcribeFile, TranscriptionError } = require("../services/transcription");

const MAX_DURATION_SEC = 10 * 60;      // 10 minutes
const MAX_BYTES = 25 * 1024 * 1024;    // download limit
const USER_COOLDOWN_MS = 15 * 1000;    // per user, protects the API quota
const MAX_REPLY_CHARS = 60000;

const lastUse = new Map();

// Indirection so tests can avoid WhatsApp, FFmpeg and Gemini.
const deps = { downloadMediaMessage, probeMedia, checkBinary, transcribeFile, now: () => Date.now() };

function formatDuration(sec) {
    const s = Math.round(sec);
    return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

module.exports = {
    name: "transcribe",
    description: "Transcribe a replied voice note, audio or video to text",
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid;
        const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });

        const found = getQuotedMedia(msg, ["audio", "video"]);
        if (found?.viewOnce) {
            return reply("🔒 View Once media is private by design and cannot be transcribed.");
        }
        if (!found) {
            return reply("❌ Reply to a *voice note*, *audio* or *video* with `.transcribe`");
        }

        if (!config.geminiApiKey) {
            return reply("❌ Transcription is not configured.\n\nThe bot owner needs to set GEMINI_API_KEY in the .env file and restart the bot.");
        }

        const declaredSeconds = toNumber(found.media.seconds);
        if (declaredSeconds > MAX_DURATION_SEC) {
            return reply(`❌ That recording is too long (${formatDuration(declaredSeconds)}). The limit is ${formatDuration(MAX_DURATION_SEC)}.`);
        }

        const user = msg.key.participant || msg.key.remoteJid;
        const now = deps.now();
        const last = lastUse.get(user) || 0;
        if (now - last < USER_COOLDOWN_MS) {
            const wait = Math.ceil((USER_COOLDOWN_MS - (now - last)) / 1000);
            return reply(`⏳ Please wait ${wait}s before transcribing again.`);
        }

        if (!deps.checkBinary("ffmpeg").available || !deps.checkBinary("ffprobe").available) {
            return reply("❌ Transcription is unavailable: FFmpeg/FFprobe is not installed on the bot computer.");
        }

        lastUse.set(user, now);
        const ws = createTempWorkspace("transcribe");
        try {
            const buffer = await downloadQuotedMedia({ sock, msg, found, maxBytes: MAX_BYTES, download: deps.downloadMediaMessage });
            const inputPath = ws.file("input");
            fs.writeFileSync(inputPath, buffer);

            let probe;
            try {
                probe = await deps.probeMedia(inputPath);
            } catch (err) {
                if (err instanceof FfprobeUnavailableError || err?.code === "FFPROBE_UNAVAILABLE") {
                    return reply("❌ Transcription is unavailable: FFprobe could not be started on the bot computer.");
                }
                if (err instanceof InvalidMediaError || err?.code === "INVALID_MEDIA") {
                    return reply("❌ That file could not be read. It may be corrupted or in an unsupported format.");
                }
                throw err;
            }

            if (!probe.hasAudio) {
                return reply("❌ That file has no audio to transcribe.");
            }
            if (probe.durationSec > MAX_DURATION_SEC + 1) {
                return reply(`❌ That recording is too long (${formatDuration(probe.durationSec)}). The limit is ${formatDuration(MAX_DURATION_SEC)}.`);
            }

            await sock.sendMessage(jid, { react: { text: "🎧", key: msg.key } }).catch(() => {});

            const { text, noSpeech } = await deps.transcribeFile(inputPath, ws, { apiKey: config.geminiApiKey });
            if (noSpeech) {
                return reply("🔇 No speech was detected in that recording.");
            }

            const body = text.length > MAX_REPLY_CHARS ? `${text.slice(0, MAX_REPLY_CHARS)}…` : text;
            console.log(`[transcribe] ok: ${formatDuration(probe.durationSec)} audio, ${text.length} chars`);
            return reply(`📝 *Transcript* (${formatDuration(probe.durationSec)})\n\n${body}`);
        } catch (err) {
            if (err instanceof MediaError) {
                lastUse.delete(user); // not the user's fault: allow an immediate retry
                return reply(err.userMessage);
            }
            if (err instanceof TranscriptionError) {
                console.error(`[transcribe] ${err.code}:`, err.cause?.message || err.message);
                if (err.code === "blocked") {
                    return reply("❌ The transcription service declined to transcribe this recording.");
                }
                const status = err.cause?.status;
                if (status) return reply(handleGeminiError(err.cause));
                if (/time[sd]? ?out|abort/i.test(err.message)) {
                    return reply("⌛ Transcription timed out. Please try a shorter recording.");
                }
                return reply("❌ Transcription failed. Please try again later.");
            }
            console.error("[transcribe] error:", err?.message || err);
            return reply("❌ Transcription failed. Please try again later.");
        } finally {
            ws.cleanup();
        }
    },

    // Exposed for tests
    _deps: deps,
    _resetCooldowns: () => lastUse.clear(),
};
