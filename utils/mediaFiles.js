/**
 * Shared helpers for commands that download and process quoted media:
 * picking the quoted media, size checks before/after download, and
 * temporary files that are always cleaned up.
 *
 * View Once media is refused centrally in handleMessage (and here as a
 * second line of defence); these helpers never unwrap it.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getQuoted, buildQuotedMediaMessage } = require("./messageUtils");

const TEMP_DIR = path.join(__dirname, "..", "temp");

class MediaError extends Error {
    /**
     * @param {string} code  machine-readable reason
     * @param {string} userMessage  safe text to show in the chat
     */
    constructor(code, userMessage, cause) {
        super(userMessage);
        this.name = "MediaError";
        this.code = code;
        this.userMessage = userMessage;
        if (cause) this.cause = cause;
    }
}

/** fileLength can be a number, a string or a protobuf Long. */
function toNumber(value) {
    if (value == null) return 0;
    if (typeof value === "number") return value;
    if (typeof value === "object" && typeof value.toNumber === "function") return value.toNumber();
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

const MB = 1024 * 1024;
const formatMB = (bytes) => `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;

/**
 * Find the quoted media of a command message.
 * Documents count as their underlying kind (audio/video/image) by mimetype.
 *
 * @param {object} msg
 * @param {Array<"image"|"video"|"audio"|"sticker">} kinds accepted kinds
 * @returns {null | { kind: string, type: string, media: object, quoted: object }}
 *   null when nothing suitable is quoted; { viewOnce: true } when it is View Once.
 */
function getQuotedMedia(msg, kinds) {
    const quoted = getQuoted(msg);
    if (!quoted) return null;
    if (quoted.viewOnce) return { viewOnce: true };

    const m = quoted.message || {};
    const direct = {
        image: "imageMessage",
        video: "videoMessage",
        audio: "audioMessage",
        sticker: "stickerMessage",
    };
    for (const kind of kinds) {
        const type = direct[kind];
        if (m[type]) return { kind, type, media: m[type], quoted };
    }

    const doc = m.documentMessage;
    if (doc?.mimetype) {
        const major = String(doc.mimetype).split("/")[0].toLowerCase();
        if (kinds.includes(major)) {
            return { kind: major, type: "documentMessage", media: doc, quoted, isDocument: true };
        }
    }
    return null;
}

/**
 * Download quoted media with size limits checked before and after downloading.
 * @returns {Promise<Buffer>}
 */
async function downloadQuotedMedia({ sock, msg, found, maxBytes, download }) {
    const declared = toNumber(found.media.fileLength);
    if (maxBytes && declared > maxBytes) {
        throw new MediaError("too_large", `❌ That file is too large (${formatMB(declared)}). The limit is ${formatMB(maxBytes)}.`);
    }

    let buffer;
    try {
        buffer = await download(
            buildQuotedMediaMessage(msg, found.quoted.ctx, { [found.type]: found.media }),
            "buffer",
            {},
            { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
        );
    } catch (err) {
        throw new MediaError("download_failed", "❌ Could not download that file. It may have expired or been deleted — ask for it to be sent again.", err);
    }

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new MediaError("empty", "❌ The file could not be downloaded (it came back empty). Ask for it to be sent again.");
    }
    if (maxBytes && buffer.length > maxBytes) {
        throw new MediaError("too_large", `❌ That file is too large (${formatMB(buffer.length)}). The limit is ${formatMB(maxBytes)}.`);
    }
    return buffer;
}

/**
 * Temporary files for one operation. Call cleanup() in a finally block.
 * @param {string} prefix
 */
function createTempWorkspace(prefix) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const id = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const files = [];
    return {
        /** @param {string} name e.g. "in.mp4" */
        file(name) {
            const p = path.join(TEMP_DIR, `${id}_${name}`);
            files.push(p);
            return p;
        },
        cleanup() {
            for (const p of files) {
                try {
                    if (fs.existsSync(p)) fs.unlinkSync(p);
                } catch {
                    // ignore cleanup errors
                }
            }
        },
    };
}

module.exports = {
    MediaError,
    getQuotedMedia,
    downloadQuotedMedia,
    createTempWorkspace,
    toNumber,
    formatMB,
    TEMP_DIR,
};
