const fs = require("fs");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const { getQuotedMedia, downloadQuotedMedia, createTempWorkspace, MediaError } = require("../utils/mediaFiles");
const { probeMedia, checkBinary, FfprobeUnavailableError, InvalidMediaError } = require("../utils/ffmpeg");
const convert = require("../services/mediaConvert");

const MAX_INPUT_BYTES = 50 * 1024 * 1024;

// Indirection so tests can avoid WhatsApp downloads.
const deps = { downloadMediaMessage, probeMedia, checkBinary };

function usage() {
    const f = convert.listFormats();
    return "❌ Usage: reply to a file with `.convert <format>`\n\n" +
        `🎵 Audio: ${f.audio.join(", ")}\n` +
        `🎬 Video: ${f.video.join(", ")}\n` +
        `🖼️ Image: ${f.image.join(", ")}\n\n` +
        "Examples: `.convert mp3`, `.convert voice`, `.convert gif`, `.convert png`";
}

/**
 * Shared conversion flow used by .convert and .toaudio.
 */
async function runConversion({ sock, msg, target }) {
    const jid = msg.key.remoteJid;
    const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });

    const format = convert.resolveFormat(target);
    if (!format) return reply(usage());

    const kinds = format.family === "image" ? ["image", "sticker"] : ["audio", "video"];
    const found = getQuotedMedia(msg, kinds);
    if (found?.viewOnce) {
        return reply("🔒 View Once media is private by design and cannot be converted.");
    }
    if (!found) {
        return reply(format.family === "image"
            ? `❌ Reply to an *image* or *sticker* with \`.convert ${format.id}\``
            : `❌ Reply to an *audio*, *voice note* or *video* with \`.convert ${format.id}\``);
    }
    if (format.family === "video" && found.kind === "audio") {
        return reply("❌ That is an audio file. Video formats need a video.");
    }

    const needsFfmpeg = format.family !== "image";
    if (needsFfmpeg && (!deps.checkBinary("ffmpeg").available || !deps.checkBinary("ffprobe").available)) {
        return reply("❌ Conversion is unavailable: FFmpeg/FFprobe is not installed on the bot computer.");
    }

    const ws = createTempWorkspace("convert");
    try {
        const buffer = await downloadQuotedMedia({ sock, msg, found, maxBytes: MAX_INPUT_BYTES, download: deps.downloadMediaMessage });
        const outputPath = ws.file(`output.${format.ext}`);

        if (format.family === "image") {
            await convert.convertImage(buffer, outputPath, format);
        } else {
            const inputPath = ws.file("input");
            fs.writeFileSync(inputPath, buffer);

            let probe;
            try {
                probe = await deps.probeMedia(inputPath);
            } catch (err) {
                if (err instanceof FfprobeUnavailableError || err?.code === "FFPROBE_UNAVAILABLE") {
                    return reply("❌ Conversion is unavailable: FFprobe could not be started on the bot computer.");
                }
                if (err instanceof InvalidMediaError || err?.code === "INVALID_MEDIA") {
                    return reply("❌ That file could not be read. It may be corrupted or in an unsupported format.");
                }
                throw err;
            }
            convert.validateInput(format, probe);
            await convert.convertWithFfmpeg(inputPath, outputPath, format);
        }

        const content = convert.buildMessage(outputPath, format, `echo-${format.id}`);
        if (format.clipSec && found.media?.seconds > format.clipSec) {
            content.caption = `✂️ First ${format.clipSec} seconds`;
        }
        await sock.sendMessage(jid, content, { quoted: msg });
    } catch (err) {
        if (err instanceof MediaError || err instanceof convert.ConvertError) {
            if (err.cause) console.error(`[convert] ${err.code}:`, err.cause.message || err.cause);
            return reply(err.userMessage);
        }
        console.error("[convert] error:", err?.message || err);
        return reply("❌ Conversion failed. Please try again.");
    } finally {
        ws.cleanup();
    }
}

module.exports = {
    name: "convert",
    description: "Convert a replied audio, video or image (e.g. .convert mp3, voice, gif, png)",
    requiresMedia: true,

    run: ({ sock, msg, args }) => runConversion({ sock, msg, target: args[0] }),

    // Shared with .toaudio; exposed for tests
    runConversion,
    _deps: deps,
};
