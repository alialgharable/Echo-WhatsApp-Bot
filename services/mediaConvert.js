/**
 * Media format conversion with FFmpeg (audio/video) and sharp (images).
 * Every FFmpeg call uses an argument list (no shell) and a timeout.
 */

const fs = require("fs");
const sharp = require("sharp");
const { runToolAsync } = require("../utils/ffmpeg");

const MB = 1024 * 1024;
const MAX_MEDIA_MESSAGE_BYTES = 16 * MB;   // WhatsApp audio/video/image messages
const MAX_DOCUMENT_BYTES = 100 * MB;       // WhatsApp documents
const FFMPEG_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * Target formats.
 *  family:   which inputs it accepts ("audio" = anything with an audio stream)
 *  send:     how the result is sent ("audio" | "voice" | "video" | "gif" | "image" | "document")
 *  maxInputSec: longest input accepted (CPU time and output size)
 */
const FORMATS = {
    mp3:   { family: "audio", ext: "mp3",  mimetype: "audio/mpeg", send: "audio", maxInputSec: 20 * 60,
             args: ["-vn", "-map", "0:a:0", "-c:a", "libmp3lame", "-q:a", "4"] },
    voice: { family: "audio", ext: "ogg",  mimetype: "audio/ogg; codecs=opus", send: "voice", maxInputSec: 20 * 60,
             args: ["-vn", "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "32k"] },
    ogg:   { family: "audio", ext: "ogg",  mimetype: "audio/ogg", send: "document", maxInputSec: 20 * 60,
             args: ["-vn", "-map", "0:a:0", "-c:a", "libopus", "-b:a", "96k"] },
    wav:   { family: "audio", ext: "wav",  mimetype: "audio/wav", send: "document", maxInputSec: 5 * 60,
             args: ["-vn", "-map", "0:a:0", "-c:a", "pcm_s16le"] },
    m4a:   { family: "audio", ext: "m4a",  mimetype: "audio/mp4", send: "document", maxInputSec: 20 * 60,
             args: ["-vn", "-map", "0:a:0", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"] },
    mp4:   { family: "video", ext: "mp4",  mimetype: "video/mp4", send: "video", maxInputSec: 3 * 60,
             args: ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
                    "-vf", "scale=trunc(min(iw\\,1280)/2)*2:-2", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"] },
    gif:   { family: "video", ext: "mp4",  mimetype: "video/mp4", send: "gif", maxInputSec: 3 * 60, clipSec: 15,
             args: ["-map", "0:v:0", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
                    "-vf", "fps=15,scale=trunc(min(iw\\,640)/2)*2:-2", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] },
    jpg:   { family: "image", ext: "jpg",  mimetype: "image/jpeg", send: "image" },
    png:   { family: "image", ext: "png",  mimetype: "image/png", send: "document" },
    webp:  { family: "image", ext: "webp", mimetype: "image/webp", send: "document" },
};
const ALIASES = { jpeg: "jpg", aac: "m4a", opus: "ogg", ptt: "voice", vn: "voice", audio: "mp3", video: "mp4" };

function resolveFormat(name) {
    const key = String(name || "").toLowerCase().replace(/^\./, "");
    // Own properties only: "constructor", "__proto__" etc. are not formats.
    const id = Object.hasOwn(FORMATS, key) ? key : (Object.hasOwn(ALIASES, key) ? ALIASES[key] : null);
    return id ? { id, ...FORMATS[id] } : null;
}

class ConvertError extends Error {
    constructor(code, userMessage, cause) {
        super(userMessage);
        this.name = "ConvertError";
        this.code = code;
        this.userMessage = userMessage;
        if (cause) this.cause = cause;
    }
}

/**
 * Check that a probed input can be converted to the target.
 * @param {object} format from resolveFormat
 * @param {{ hasAudio: boolean, hasVideo: boolean, durationSec: number }} probe
 */
function validateInput(format, probe) {
    if (format.family === "audio" && !probe.hasAudio) {
        throw new ConvertError("no_audio", "❌ That file has no audio track to convert.");
    }
    if (format.family === "video" && !probe.hasVideo) {
        throw new ConvertError("no_video", "❌ That file has no video to convert.");
    }
    if (format.maxInputSec && probe.durationSec > format.maxInputSec) {
        const min = Math.round(format.maxInputSec / 60);
        throw new ConvertError("too_long", `❌ That file is too long for ${format.id.toUpperCase()} conversion (limit ${min} min).`);
    }
}

/** Audio/video conversion. */
async function convertWithFfmpeg(inputPath, outputPath, format) {
    const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", inputPath];
    if (format.clipSec) args.push("-t", String(format.clipSec));
    args.push(...format.args, outputPath);
    try {
        await runToolAsync("ffmpeg", args, { timeout: FFMPEG_TIMEOUT_MS });
    } catch (err) {
        const reason = String(err.stderr || err.message).split(/\r?\n/).filter(Boolean).pop() || "ffmpeg failed";
        if (err.killed || /timed? ?out/i.test(reason)) {
            throw new ConvertError("timeout", "⌛ Conversion took too long. Try a shorter file.", err);
        }
        throw new ConvertError("ffmpeg_failed", "❌ Conversion failed. The file may be corrupted or in an unsupported format.", new Error(reason));
    }
}

/** Image conversion (first frame of animated images). */
async function convertImage(inputBuffer, outputPath, format) {
    let pipeline;
    try {
        pipeline = sharp(inputBuffer, { failOn: "none" }).rotate();
        if (format.id === "jpg") pipeline = pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 90 });
        if (format.id === "png") pipeline = pipeline.png();
        if (format.id === "webp") pipeline = pipeline.webp({ quality: 90 });
        await pipeline.toFile(outputPath);
    } catch (err) {
        throw new ConvertError("image_failed", "❌ That image could not be converted. It may be corrupted or in an unsupported format.", err);
    }
}

/**
 * Build the sock.sendMessage content for a converted file.
 * @returns {object}
 */
function buildMessage(outputPath, format, baseName = "converted") {
    const size = fs.statSync(outputPath).size;
    if (size === 0) {
        throw new ConvertError("empty_output", "❌ Conversion produced an empty file.");
    }
    const limit = format.send === "document" ? MAX_DOCUMENT_BYTES : MAX_MEDIA_MESSAGE_BYTES;
    if (size > limit) {
        throw new ConvertError("output_too_large", `❌ The converted file is too large to send (${(size / MB).toFixed(1)} MB).`);
    }
    const data = fs.readFileSync(outputPath);
    switch (format.send) {
        case "audio": return { audio: data, mimetype: format.mimetype };
        case "voice": return { audio: data, mimetype: format.mimetype, ptt: true };
        case "video": return { video: data, mimetype: format.mimetype };
        case "gif":   return { video: data, mimetype: format.mimetype, gifPlayback: true };
        case "image": return { image: data, mimetype: format.mimetype };
        default:
            return { document: data, mimetype: format.mimetype, fileName: `${baseName}.${format.ext}` };
    }
}

function listFormats() {
    return {
        audio: Object.keys(FORMATS).filter((k) => FORMATS[k].family === "audio"),
        video: Object.keys(FORMATS).filter((k) => FORMATS[k].family === "video"),
        image: Object.keys(FORMATS).filter((k) => FORMATS[k].family === "image"),
    };
}

module.exports = {
    FORMATS,
    resolveFormat,
    validateInput,
    convertWithFfmpeg,
    convertImage,
    buildMessage,
    listFormats,
    ConvertError,
    MAX_MEDIA_MESSAGE_BYTES,
    MAX_DOCUMENT_BYTES,
};
