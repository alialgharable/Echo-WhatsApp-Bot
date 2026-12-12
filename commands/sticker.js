const axios = require("axios")
const FormData = require("form-data")
const fs = require("fs")
const sharp = require("sharp")
const { downloadMediaMessage } = require("@whiskeysockets/baileys")
const config = require("../config")
const settings = require("../helper_commands/settings")
const { runToolAsync, checkBinary } = require("../utils/ffmpeg")
const { getQuotedMedia, downloadQuotedMedia, createTempWorkspace, MediaError } = require("../utils/mediaFiles")

const STICKER_SIZE = 512
const MAX_STATIC_BYTES = 98_000       // WhatsApp static sticker limit (~100 KB)
const MAX_ANIMATED_BYTES = 490_000    // WhatsApp animated sticker limit (~500 KB)
const MAX_VIDEO_SECONDS = 6
const MAX_INPUT_BYTES = 30 * 1024 * 1024
const MAX_META_LENGTH = 60

// Quality ladders: try the best quality first, step down until the size limit fits.
const STATIC_QUALITIES = [80, 65, 50, 35, 20]
const ANIMATED_PRESETS = [ // [side, fps, quality]
    [512, 15, 60],
    [512, 12, 45],
    [512, 10, 30],
    [384, 10, 30],
    [320, 8, 25],
]

// Indirection so tests can replace network calls.
const deps = {
    downloadMediaMessage,
    loadStickerLib: () => import("wa-sound-sticker"),
    removeBackground: (buffer) => removeBackground(buffer),
}

/**
 * Parse `.sticker [crop] [nobg] [Pack name | Author]`.
 */
function parseOptions(args) {
    const words = [...args]
    const opts = { crop: false, nobg: false }
    while (words.length && ["crop", "nobg"].includes(words[0].toLowerCase())) {
        opts[words.shift().toLowerCase()] = true
    }
    const rest = words.join(" ").trim()
    const [pack, author] = rest ? rest.split("|").map(s => s.trim().slice(0, MAX_META_LENGTH)) : []
    opts.packName = pack || `${settings.botName || "Echo"} Stickers`
    opts.publisher = author || settings.botName || "Echo"
    return opts
}

function resizeOptions(crop) {
    return {
        fit: crop ? "cover" : "contain",
        position: "centre",
        background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
}

/**
 * Image (static or animated) -> WebP sticker within WhatsApp's size limits.
 * @returns {Promise<{ webp: Buffer, animated: boolean }>}
 */
async function imageToSticker(buffer, { crop = false } = {}) {
    const meta = await sharp(buffer, { failOn: "none", animated: true }).metadata()
    const animated = (meta.pages || 1) > 1

    if (animated) {
        for (const [side, , q] of ANIMATED_PRESETS) {
            const webp = await sharp(buffer, { failOn: "none", animated: true })
                .resize(side, side, resizeOptions(crop))
                .webp({ quality: q, effort: 4, loop: 0 })
                .toBuffer()
            if (webp.length <= MAX_ANIMATED_BYTES) return { webp, animated: true }
        }
        throw new MediaError("too_large", "❌ That animation is too large for a sticker even at low quality. Try a shorter clip.")
    }

    let webp
    for (const q of STATIC_QUALITIES) {
        webp = await sharp(buffer, { failOn: "none" })
            .rotate() // respect EXIF orientation
            .resize(STICKER_SIZE, STICKER_SIZE, resizeOptions(crop))
            .webp({ quality: q, effort: 4 })
            .toBuffer()
        if (webp.length <= MAX_STATIC_BYTES) break
    }
    return { webp, animated: false }
}

/** Back-compat helper used by tests: static image -> sticker WebP buffer. */
async function imageToStickerWebp(buffer) {
    return (await imageToSticker(buffer)).webp
}

/**
 * Video/GIF -> animated WebP sticker (first 6 s), aspect ratio kept.
 */
async function videoToSticker(inputPath, ws, { crop = false } = {}) {
    for (const [side, fps, q] of ANIMATED_PRESETS) {
        const out = ws.file(`anim_${side}_${q}.webp`)
        const scale = crop
            ? `scale=${side}:${side}:force_original_aspect_ratio=increase,crop=${side}:${side}`
            : `scale=${side}:${side}:force_original_aspect_ratio=decrease,pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
        await runToolAsync("ffmpeg", [
            "-y", "-hide_banner", "-loglevel", "error",
            "-t", String(MAX_VIDEO_SECONDS), "-i", inputPath,
            "-an", "-vf", `fps=${fps},${scale},format=yuva420p`,
            "-c:v", "libwebp", "-quality", String(q), "-compression_level", "4",
            "-loop", "0",
            out
        ], { timeout: 2 * 60 * 1000 })
        const webp = fs.readFileSync(out)
        if (webp.length <= MAX_ANIMATED_BYTES) return { webp, animated: true }
    }
    throw new MediaError("too_large", "❌ That video is too detailed for a sticker even at low quality. Try a shorter or simpler clip.")
}

/** Decode formats sharp cannot read (e.g. HEIC on some builds) via FFmpeg, then convert. */
async function imageViaFfmpeg(inputPath, ws, opts) {
    const png = ws.file("decoded.png")
    await runToolAsync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", inputPath, "-frames:v", "1", png],
        { timeout: 60 * 1000 })
    return imageToSticker(fs.readFileSync(png), opts)
}

async function removeBackground(buffer) {
    const formData = new FormData()
    formData.append("image_file", buffer, { filename: "input.png", contentType: "image/png" })
    formData.append("size", "auto")
    const response = await axios.post("https://api.remove.bg/v1.0/removebg", formData, {
        headers: { ...formData.getHeaders(), "X-Api-Key": config.REMOVE_BG_API_KEY },
        responseType: "arraybuffer",
        timeout: 60000
    })
    return Buffer.from(response.data)
}

/** Add WhatsApp sticker metadata (pack, author, emoji). Never fails the sticker. */
async function addMetadata(webp, { packName, publisher, animated }) {
    try {
        const lib = await deps.loadStickerLib()
        const meta = lib.buildWhatsAppStickerMeta({ packName, publisher, emojis: ["✨"] })
        return lib.injectWhatsAppExif(webp, meta)
    } catch (err) {
        console.error("STICKER: metadata could not be added:", err?.message || err)
        return webp
    }
}

module.exports = {
    name: "sticker",
    description: "Image/video/GIF to sticker. Options: crop, nobg, Pack | Author",
    requiresMedia: true,

    run: async ({ sock, msg, args = [] }) => {
        const jid = msg.key.remoteJid
        const opts = parseOptions(args)

        const found = getQuotedMedia(msg, ["image", "video", "sticker"])
        if (found?.viewOnce) {
            return sock.sendMessage(jid, { text: "🔒 View Once media is private by design and cannot be turned into a sticker." })
        }
        if (!found) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to an *image or video* with `.sticker`\n\n" +
                      "Options: `.sticker crop` (fill the square), `.sticker nobg` (remove background), " +
                      "`.sticker My Pack | Me` (pack name and author)"
            })
        }

        if (opts.nobg) {
            if (found.kind !== "image") {
                return sock.sendMessage(jid, { text: "❌ `nobg` only works on images." })
            }
            if (!config.REMOVE_BG_API_KEY) {
                return sock.sendMessage(jid, {
                    text: "❌ Background removal is not configured.\n\nThe bot owner needs to set REMOVE_BG_API_KEY in the .env file and restart the bot."
                })
            }
        }

        const ws = createTempWorkspace("sticker")
        try {
            const buffer = await downloadQuotedMedia({ sock, msg, found, maxBytes: MAX_INPUT_BYTES, download: deps.downloadMediaMessage })
            let result

            if (found.kind === "video") {
                if (!checkBinary("ffmpeg").available) {
                    return sock.sendMessage(jid, { text: "❌ Video stickers are unavailable: FFmpeg is not installed on the bot computer." })
                }
                const inputPath = ws.file("input")
                fs.writeFileSync(inputPath, buffer)
                result = await videoToSticker(inputPath, ws, opts)
            } else {
                let source = buffer
                if (opts.nobg) {
                    try {
                        source = await deps.removeBackground(buffer)
                    } catch (err) {
                        console.error("STICKER: remove.bg failed:", err?.response?.status || err?.message || err)
                        return sock.sendMessage(jid, { text: "❌ Background removal failed. Please try again later." })
                    }
                }
                try {
                    result = await imageToSticker(source, opts)
                } catch (err) {
                    if (err instanceof MediaError) throw err
                    console.error("STICKER: sharp could not decode image, trying FFmpeg:", err?.message || err)
                    if (!checkBinary("ffmpeg").available) throw err
                    const inputPath = ws.file("input")
                    fs.writeFileSync(inputPath, source)
                    result = await imageViaFfmpeg(inputPath, ws, opts)
                }
            }

            const sticker = await addMetadata(result.webp, { ...opts, animated: result.animated })
            await sock.sendMessage(jid, { sticker }, { quoted: msg })
        } catch (err) {
            if (err instanceof MediaError) {
                return sock.sendMessage(jid, { text: err.userMessage })
            }
            console.error("STICKER: failed:", err?.message || err)
            await sock.sendMessage(jid, {
                text: found.kind === "video"
                    ? "❌ Could not create the sticker from this video. Please try a shorter or different video."
                    : "❌ Could not create the sticker from this image. Please try again or use a different image."
            })
        } finally {
            ws.cleanup()
        }
    },

    // Exposed for tests
    _deps: deps,
    _imageToStickerWebp: imageToStickerWebp,
    _imageToSticker: imageToSticker,
    _parseOptions: parseOptions,
    MAX_STATIC_BYTES,
    MAX_ANIMATED_BYTES,
}
