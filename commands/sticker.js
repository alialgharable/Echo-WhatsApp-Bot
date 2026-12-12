const axios = require("axios")
const FormData = require("form-data")
const fs = require("fs")
const path = require("path")
const sharp = require("sharp")
const { downloadMediaMessage } = require("@whiskeysockets/baileys")
const { REMOVE_BG_API_KEY } = require("../config")
const { runFfmpeg } = require("../utils/ffmpeg")

const STICKER_SIZE = 512

/**
 * Image -> 512x512 WebP sticker, aspect ratio kept, transparent padding.
 * (Replaces the Jimp v0 code, which cannot run on the installed jimp 1.x.)
 */
async function imageToStickerWebp(buffer) {
    return sharp(buffer, { failOn: "none" })
        .rotate() // respect EXIF orientation
        .resize(STICKER_SIZE, STICKER_SIZE, {
            fit: "contain",
            background: { r: 0, g: 0, b: 0, alpha: 0 }
        })
        .webp({ quality: 70 })
        .toBuffer()
}

function ffmpegAsync(args) {
    return new Promise((res, rej) => {
        runFfmpeg(args, (e, _, stderr) => {
            if (e) rej(new Error(String(stderr || e.message).split(/\r?\n/).filter(Boolean).pop() || "ffmpeg failed"))
            else res()
        })
    })
}

// Indirection so tests can replace the network download.
const deps = { downloadMediaMessage }

module.exports = {
    name: "sticker",
    description: "Convert an image or short video into a sticker",
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid
        const ctx = msg.message?.extendedTextMessage?.contextInfo
        const quoted = ctx?.quotedMessage

        if (!quoted?.imageMessage && !quoted?.videoMessage) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to an *image or video* with `.sticker`"
            })
        }

        const mediaMsg = {
            key: {
                remoteJid: jid,
                fromMe: false,
                id: ctx.stanzaId,
                participant: ctx.participant
            },
            message: quoted
        }

        const tempDir = path.join(__dirname, "../temp")
        fs.mkdirSync(tempDir, { recursive: true })

        if (quoted.imageMessage) {
            try {
                const imgBuffer = await deps.downloadMediaMessage(
                    mediaMsg,
                    "buffer",
                    {},
                    {
                        logger: sock.logger,
                        reuploadRequest: sock.updateMediaMessage
                    }
                )

                let stickerBuffer = null
                try {
                    stickerBuffer = await imageToStickerWebp(imgBuffer)
                } catch (convertErr) {
                    console.error("STICKER: local image conversion failed:", convertErr?.message || convertErr)
                }

                if (stickerBuffer) {
                    await sock.sendMessage(jid, { sticker: stickerBuffer })
                    return
                }

                if (!REMOVE_BG_API_KEY) {
                    return sock.sendMessage(jid, {
                        text: "❌ This image format could not be converted to a sticker. Try sending it as a normal photo (JPEG/PNG)."
                    })
                }

                const inputPng = path.join(tempDir, `img_${Date.now()}.png`)
                const outputWebp = path.join(tempDir, `sticker_${Date.now()}.webp`)

                const formData = new FormData()
                formData.append("image_file", imgBuffer, {
                    filename: "input.png",
                    contentType: "image/png"
                })
                formData.append("size", "auto")

                const response = await axios.post(
                    "https://api.remove.bg/v1.0/removebg",
                    formData,
                    {
                        headers: {
                            ...formData.getHeaders(),
                            "X-Api-Key": REMOVE_BG_API_KEY
                        },
                        responseType: "arraybuffer",
                        timeout: 60000
                    }
                )

                fs.writeFileSync(inputPng, response.data)

                await ffmpegAsync([
                    "-y", "-i", inputPng,
                    "-vf", "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
                    "-c:v", "libwebp", "-q:v", "70", "-pix_fmt", "yuva420p",
                    outputWebp
                ])

                await sock.sendMessage(jid, {
                    sticker: fs.readFileSync(outputWebp)
                })

                fs.unlinkSync(inputPng)
                fs.unlinkSync(outputWebp)

            } catch (err) {
                console.error("STICKER: image sticker failed:", err?.message || err)
                await sock.sendMessage(jid, {
                    text: "❌ Could not create the sticker from this image. Please try again or use a different image."
                })
            }
            return
        }

        if (quoted.videoMessage) {
            const inputPath = path.join(tempDir, `vid_${Date.now()}.mp4`)
            const outputPath = path.join(tempDir, `sticker_${Date.now()}.webp`)

            try {
                const videoBuffer = await deps.downloadMediaMessage(
                    mediaMsg,
                    "buffer",
                    {},
                    {
                        logger: sock.logger,
                        reuploadRequest: sock.updateMediaMessage
                    }
                )

                fs.writeFileSync(inputPath, videoBuffer)

                await ffmpegAsync([
                    "-y", "-t", "6",
                    "-i", inputPath,
                    "-vf", "scale=512:512,fps=12,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
                    "-c:v", "libwebp", "-q:v", "70", "-pix_fmt", "yuva420p",
                    "-loop", "0",
                    outputPath
                ])

                await sock.sendMessage(jid, {
                    sticker: fs.readFileSync(outputPath)
                })

            } catch (err) {
                console.error("STICKER: video sticker failed:", err?.message || err)
                await sock.sendMessage(jid, {
                    text: "❌ Could not create the sticker from this video. Please try a shorter or different video."
                })
            }

            if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath)
            if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath)
        }
    },

    // Exposed for tests
    _deps: deps,
    _imageToStickerWebp: imageToStickerWebp
}
