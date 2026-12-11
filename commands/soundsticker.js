const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { getQuoted, buildQuotedMediaMessage } = require('../utils/messageUtils');
const {
    ensureFfmpegOnPath,
    checkBinary,
    probeMedia,
    FfprobeUnavailableError,
    InvalidMediaError,
} = require('../utils/ffmpeg');

const MAX_DURATION_SEC = 6;
// WhatsApp reports e.g. 6.04s for a clip trimmed to "6 seconds"; the library
// cuts the audio and animation at exactly MAX_DURATION_SEC anyway.
const DURATION_TOLERANCE_SEC = 0.15;
const PACK_NAME = 'Echo Sound Stickers';
const PUBLISHER = 'Echo Bot';

// Indirection so tests can replace network, ffmpeg and library calls.
const deps = {
    downloadMediaMessage,
    probeMedia,
    checkBinary,
    loadLibrary: () => import('wa-sound-sticker'),
};

const MESSAGES = {
    notVideo: "❌ Reply to a *video* with `.soundsticker`.\n\n" +
              "Only video messages can be converted to sound stickers.",
    noQuote: "❌ Reply to a *video* with `.soundsticker`",
    viewOnce: "🔒 This is a *View Once* video.\n\n" +
              "View Once media is private by design, so it cannot be turned into a sticker.",
    noAudio: "❌ This video has no audio.\n\n" +
             "Sound stickers require a video with sound.",
    noAudioGif: "❌ This video has no audio — it was sent as a GIF, and WhatsApp GIFs never carry sound.\n\n" +
                "Sound stickers require a video with sound.",
    ffmpegMissing: "❌ Sound stickers are unavailable: FFmpeg/FFprobe is not installed on the bot's computer.\n\n" +
                   "The bot owner needs to install FFmpeg (see SETUP.md). Your video was not checked.",
    download: "❌ Could not download that video. It may have expired or been deleted — ask for it to be sent again.",
    invalid: "❌ This video could not be read. It may be corrupted or in an unsupported format.",
    tooLong: (sec) => `❌ Video is too long (${sec.toFixed(1)}s).\n\n` +
                      `Sound stickers must be ${MAX_DURATION_SEC} seconds or less.`,
};

function log(...args) {
    console.log('[soundsticker]', ...args);
}

module.exports = {
    name: 'soundsticker',
    description: 'Convert a quoted video into a native WhatsApp sound sticker',
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid;
        const quoted = getQuoted(msg);

        if (!quoted) {
            return sock.sendMessage(jid, { text: MESSAGES.noQuote });
        }
        if (quoted.viewOnce) {
            return sock.sendMessage(jid, { text: MESSAGES.viewOnce });
        }

        const videoMessage = quoted.message?.videoMessage;
        if (!videoMessage) {
            return sock.sendMessage(jid, { text: MESSAGES.notVideo });
        }

        // Reject obviously long videos before downloading anything.
        const declaredSeconds = Number(videoMessage.seconds) || 0;
        if (declaredSeconds > MAX_DURATION_SEC + 1) {
            return sock.sendMessage(jid, { text: MESSAGES.tooLong(declaredSeconds) });
        }

        // Check tooling before downloading, and never mistake a missing
        // ffprobe for "the video has no audio".
        ensureFfmpegOnPath();
        const ffprobe = deps.checkBinary('ffprobe');
        const ffmpeg = deps.checkBinary('ffmpeg');
        if (!ffprobe.available || !ffmpeg.available) {
            const missing = [!ffmpeg.available && `ffmpeg (${ffmpeg.command}: ${ffmpeg.error})`,
                             !ffprobe.available && `ffprobe (${ffprobe.command}: ${ffprobe.error})`]
                .filter(Boolean).join(', ');
            console.error(`[soundsticker] FFmpeg tooling unavailable: ${missing}`);
            return sock.sendMessage(jid, { text: MESSAGES.ffmpegMissing });
        }

        const tempDir = path.join(__dirname, '..', 'temp');
        fs.mkdirSync(tempDir, { recursive: true });
        const sourceVideoPath = path.join(tempDir, `soundsticker_src_${crypto.randomBytes(6).toString('hex')}.mp4`);

        try {
            // 1. Download
            let videoBuffer;
            try {
                videoBuffer = await deps.downloadMediaMessage(
                    buildQuotedMediaMessage(msg, quoted.ctx, { videoMessage }),
                    'buffer',
                    {},
                    { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
                );
            } catch (err) {
                console.error('[soundsticker] download failed:', err?.message || err);
                return sock.sendMessage(jid, { text: MESSAGES.download });
            }
            if (!Buffer.isBuffer(videoBuffer) || videoBuffer.length === 0) {
                console.error('[soundsticker] download returned no data');
                return sock.sendMessage(jid, { text: MESSAGES.download });
            }

            fs.writeFileSync(sourceVideoPath, videoBuffer);

            // 2. Probe streams and duration
            let probe;
            try {
                probe = await deps.probeMedia(sourceVideoPath);
            } catch (err) {
                if (err instanceof FfprobeUnavailableError || err?.code === 'FFPROBE_UNAVAILABLE') {
                    console.error('[soundsticker]', err.message);
                    return sock.sendMessage(jid, { text: MESSAGES.ffmpegMissing });
                }
                if (err instanceof InvalidMediaError || err?.code === 'INVALID_MEDIA') {
                    console.error('[soundsticker]', err.message);
                    return sock.sendMessage(jid, { text: MESSAGES.invalid });
                }
                throw err;
            }

            log(
                `probe: ${videoBuffer.length} bytes, mimetype=${videoMessage.mimetype || 'unknown'}, ` +
                `gif=${Boolean(videoMessage.gifPlayback)}, format=${probe.formatName}, ` +
                `video streams=${probe.videoStreams}, audio streams=${probe.audioStreams}, ` +
                `duration=${probe.durationSec.toFixed(2)}s`
            );

            if (!probe.hasVideo) {
                return sock.sendMessage(jid, { text: MESSAGES.invalid });
            }
            if (!probe.hasAudio) {
                return sock.sendMessage(jid, {
                    text: videoMessage.gifPlayback ? MESSAGES.noAudioGif : MESSAGES.noAudio
                });
            }
            if (!(probe.durationSec > 0)) {
                return sock.sendMessage(jid, { text: MESSAGES.invalid });
            }
            if (probe.durationSec > MAX_DURATION_SEC + DURATION_TOLERANCE_SEC) {
                return sock.sendMessage(jid, { text: MESSAGES.tooLong(probe.durationSec) });
            }

            // 3. Build the sticker (animated WebP + Ogg Opus audio)
            const {
                createSoundSticker,
                buildWhatsAppStickerMeta,
                injectWhatsAppExif,
                parseWebpInfo,
                sendSoundSticker,
            } = await deps.loadLibrary();

            const result = await createSoundSticker({
                filePath: sourceVideoPath,
                useVideoAudio: true,
                maxDurationSec: MAX_DURATION_SEC,
                emojis: ['🔊'],
                packName: PACK_NAME,
                publisher: PUBLISHER,
                fit: 'contain'
            });

            if (!result?.webpBuffer?.length) throw new Error('Failed to create WebP: empty buffer');
            if (!result.audioBuffer?.length) throw new Error('Failed to extract audio: empty buffer');
            if (result.audioMimetype !== 'audio/ogg; codecs=opus') {
                throw new Error(`Invalid audio mimetype: ${result.audioMimetype}`);
            }
            if (!result.isAnimated) throw new Error('WebP is not animated');

            // Rebuild EXIF without sound-sha256 for iOS compatibility
            // (the library includes it by default, which breaks iOS playback).
            const exifMeta = buildWhatsAppStickerMeta({
                packName: PACK_NAME,
                publisher: PUBLISHER,
                emojis: ['🔊'],
                soundSha256: null
            });
            const webpWithExif = injectWhatsAppExif(result.webpBuffer, exifMeta, {
                forceAnimatedDurationMs: Math.round(result.audioSeconds * 1000)
            });

            const finalInfo = parseWebpInfo(webpWithExif);
            if (!finalInfo.isAnimated) throw new Error('Final WebP is not animated');

            const exifCheck = extractExifMeta(webpWithExif);
            if (exifCheck && exifCheck['sound-sha256']) {
                console.warn('[soundsticker] sound-sha256 found in EXIF, iOS compatibility may be affected');
            }

            // 4. Send one native sound sticker
            const sendResult = await sendSoundSticker(sock, jid, {
                webpBuffer: webpWithExif,
                width: finalInfo.width,
                height: finalInfo.height,
                isAnimated: finalInfo.isAnimated,
                emojis: ['🔊'],
                audioBuffer: result.audioBuffer,
                audioSeconds: result.audioSeconds,
                audioMimetype: 'audio/ogg; codecs=opus',
                soundSha256: null,
                exifMeta,
                quoted: msg
            });

            if (!sendResult || !sendResult.messageId) {
                throw new Error('Failed to send sound sticker');
            }

            log(`sent (webp ${webpWithExif.length} bytes, audio ${result.audioBuffer.length} bytes, ${result.audioSeconds}s)`);
        } catch (err) {
            console.error('[soundsticker] error:', err?.message || err);
            await sock.sendMessage(jid, {
                text: `❌ Sound sticker error:\n\n${getUserFriendlyError(err)}`
            });
        } finally {
            cleanupFile(sourceVideoPath);
        }
    },

    // Exposed for tests
    _deps: deps,
    _messages: MESSAGES,
};

// Extract the WhatsApp EXIF JSON from a WebP, if present
function extractExifMeta(webpBuffer) {
    try {
        const buf = Buffer.isBuffer(webpBuffer) ? webpBuffer : Buffer.from(webpBuffer);
        if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF') {
            return null;
        }

        let offset = 12;
        while (offset + 8 <= buf.length) {
            const fourcc = buf.toString('ascii', offset, offset + 4);
            const size = buf.readUInt32LE(offset + 4);
            const dataEnd = offset + 8 + size;

            if (fourcc === 'EXIF' && size >= 26) {
                const exifData = buf.subarray(offset + 8, dataEnd);
                if (exifData.readUInt16BE(10) === 0x5741) {
                    const len = exifData.readUInt32BE(14);
                    const off = exifData.readUInt32BE(18);
                    if (off + len <= exifData.length) {
                        return JSON.parse(exifData.subarray(off, off + len).toString('utf8'));
                    }
                }
            }

            offset = dataEnd + (size & 1);
        }
        return null;
    } catch {
        return null;
    }
}

function getUserFriendlyError(err) {
    const errStr = String(err?.message || err).toLowerCase();

    if (errStr.includes('enoent') || errStr.includes('spawn')) {
        return 'FFmpeg could not be started on the bot computer. The bot owner should check the FFmpeg installation.';
    }
    if (errStr.includes('exceeds') || errStr.includes('limit')) {
        return 'The sticker came out too large for WhatsApp. Try a shorter or simpler video.';
    }
    if (errStr.includes('ffprobe') || errStr.includes('ffmpeg') || errStr.includes('transcode') || errStr.includes('command failed')) {
        return 'Video processing failed. The video format may not be supported.';
    }
    if (errStr.includes('empty')) {
        return 'Failed to process the video. Please try a different video.';
    }
    return 'An error occurred while creating the sound sticker. Please try again.';
}

function cleanupFile(filePath) {
    try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
        // Ignore cleanup errors
    }
}
