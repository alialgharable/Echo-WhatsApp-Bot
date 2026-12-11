const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

function resolveBinary(winName, unixName) {
    const local = path.join(__dirname, "..", "bin", winName);
    if (process.platform === "win32" && fs.existsSync(local)) {
        return `"${local}"`;
    }
    return unixName;
}

const FFMPEG = resolveBinary("ffmpeg.exe", "ffmpeg");
const FFPROBE = resolveBinary("ffprobe.exe", "ffprobe");

module.exports = {
    name: 'soundsticker',
    description: 'Convert a quoted video into a native WhatsApp sound sticker',
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid;
        const ctx = msg.message?.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;

        // Validate quoted message
        if (!quoted) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to a *video* with `.soundsticker`"
            });
        }

        if (!quoted.videoMessage) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to a *video* with `.soundsticker`.\n\n" +
                      "Only video messages can be converted to sound stickers."
            });
        }

        // Construct media message with proper sender info
        const mediaMsg = {
            key: {
                remoteJid: jid,
                fromMe: false,
                id: ctx.stanzaId,
                participant: ctx.participant
            },
            message: quoted
        };

        const tempDir = path.join(__dirname, "../temp");
        fs.mkdirSync(tempDir, { recursive: true });

        // Generate unique temp file names
        const sourceVideoPath = path.join(tempDir, `soundsticker_src_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp4`);
        let downloadedBuffer;

        try {
            // Download the quoted video
            downloadedBuffer = await downloadMediaMessage(
                mediaMsg,
                "buffer",
                {},
                {
                    logger: sock.logger,
                    reuploadRequest: sock.updateMediaMessage
                }
            );

            if (!downloadedBuffer || downloadedBuffer.length === 0) {
                throw new Error('Downloaded video is empty');
            }

            // Write to temp file for ffprobe inspection
            fs.writeFileSync(sourceVideoPath, downloadedBuffer);

            // Validate video has audio stream using ffprobe
            const hasAudio = checkHasAudio(sourceVideoPath);
            if (!hasAudio) {
                return sock.sendMessage(jid, {
                    text: "❌ This video has no audio.\n\n" +
                          "Sound stickers require a video with sound."
                });
            }

            // Validate duration using ffprobe
            const duration = probeDurationSec(sourceVideoPath);
            if (!isValidDuration(duration)) {
                throw new Error(`Invalid duration: ${duration}`);
            }

            if (duration > 6) {
                return sock.sendMessage(jid, {
                    text: `❌ Video is too long (${duration.toFixed(1)}s).\n\n` +
                          "Sound stickers must be 6 seconds or less."
                });
            }

            // Import the library dynamically (ESM)
            const { createSoundSticker, buildWhatsAppStickerMeta, injectWhatsAppExif, parseWebpInfo } = await import('wa-sound-sticker');

            // Create sound sticker with the library
            const result = await createSoundSticker({
                filePath: sourceVideoPath,
                useVideoAudio: true,
                maxDurationSec: 6,
                emojis: ['🔊'],
                packName: 'Echo Sound Stickers',
                publisher: 'Echo Bot',
                fit: 'contain'
            });

            // Validate the result
            if (!result.webpBuffer || result.webpBuffer.length === 0) {
                throw new Error('Failed to create WebP: empty buffer');
            }

            if (!result.audioBuffer || result.audioBuffer.length === 0) {
                throw new Error('Failed to extract audio: empty buffer');
            }

            if (result.audioMimetype !== 'audio/ogg; codecs=opus') {
                throw new Error(`Invalid audio mimetype: ${result.audioMimetype}`);
            }

            if (!result.isAnimated) {
                throw new Error('WebP is not animated');
            }

            // Rebuild EXIF without sound-sha256 for iOS compatibility
            // The library includes sound-sha256 by default, which breaks iOS playback
            const exifMeta = buildWhatsAppStickerMeta({
                packName: 'Echo Sound Stickers',
                publisher: 'Echo Bot',
                emojis: ['🔊'],
                soundSha256: null  // Explicitly exclude for iOS compatibility
            });

            // Re-inject EXIF without sound-sha256
            const webpWithExif = injectWhatsAppExif(result.webpBuffer, exifMeta, {
                forceAnimatedDurationMs: Math.round(result.audioSeconds * 1000)
            });

            // Verify the final WebP
            const finalInfo = parseWebpInfo(webpWithExif);
            if (!finalInfo.isAnimated) {
                throw new Error('Final WebP is not animated');
            }

            // Extract EXIF to verify sound-sha256 is not present
            const exifCheck = extractExifMeta(webpWithExif);
            if (exifCheck && exifCheck['sound-sha256']) {
                console.warn('⚠️  sound-sha256 found in EXIF, iOS compatibility may be affected');
            }

            // Import sendSoundSticker
            const { sendSoundSticker } = await import('wa-sound-sticker');

            // Send the sound sticker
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
                exifMeta: exifMeta,
                quoted: msg
            });

            if (!sendResult || !sendResult.messageId) {
                throw new Error('Failed to send sound sticker');
            }

            console.log(`✅ Sound sticker sent: ${sendResult.messageId}`);

        } catch (err) {
            console.error('SOUNDSTICKER ERROR:', err);
            await sock.sendMessage(jid, {
                text: `❌ Sound sticker error:\n\n${getUserFriendlyError(err)}`
            });
        } finally {
            // Cleanup: delete source video
            cleanupFile(sourceVideoPath);
        }
    }
};

// Helper function to check if video has audio stream
function checkHasAudio(filePath) {
    try {
        const out = execFileSync(
            FFPROBE,
            [
                '-v', 'error',
                '-select_streams', 'a',
                '-show_entries', 'stream=codec_type',
                '-of', 'json',
                filePath
            ],
            { timeout: 15000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        );

        const streams = JSON.parse(out).streams || [];
        return streams.some(s => s.codec_type === 'audio');
    } catch {
        return false;
    }
}

// Helper function to probe duration
function probeDurationSec(filePath) {
    try {
        const out = execFileSync(
            FFPROBE,
            [
                '-v', 'error',
                '-show_entries', 'format=duration',
                '-of', 'default=noprint_wrappers=1:nokey=1',
                filePath
            ],
            { timeout: 15000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        ).trim();

        const parsed = parseFloat(out);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
        return 0;
    }
}

// Helper function to validate duration
function isValidDuration(duration) {
    return Number.isFinite(duration) && duration > 0;
}

// Helper function to extract EXIF metadata from WebP
function extractExifMeta(webpBuffer) {
    try {
        // Simple check for EXIF chunk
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
                // Check for WA tag (0x5741)
                if (exifData.readUInt16BE(10) === 0x5741) {
                    const len = exifData.readUInt32BE(14);
                    const off = exifData.readUInt32BE(18);
                    if (off + len <= exifData.length) {
                        const jsonStr = exifData.subarray(off, off + len).toString('utf8');
                        return JSON.parse(jsonStr);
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

// Helper function to get user-friendly error message
function getUserFriendlyError(err) {
    const errStr = err.toString().toLowerCase();

    if (errStr.includes('no audio')) {
        return 'This video has no audio. Sound stickers require a video with sound.';
    }
    if (errStr.includes('too long') || errStr.includes('duration') || errStr.includes('> 6')) {
        return 'Video is too long. Sound stickers must be 6 seconds or less.';
    }
    if (errStr.includes('ffprobe') || errStr.includes('ffmpeg')) {
        return 'Video processing failed. The video format may not be supported.';
    }
    if (errStr.includes('empty') || errStr.includes('no buffer')) {
        return 'Failed to process the video. Please try a different video.';
    }
    if (errStr.includes('download')) {
        return 'Failed to download the video. Please try again.';
    }

    return 'An error occurred while creating the sound sticker. Please try again.';
}

// Helper function to cleanup files safely
function cleanupFile(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    } catch {
        // Ignore cleanup errors
    }
}
