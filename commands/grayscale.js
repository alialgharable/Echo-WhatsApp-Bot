const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { exec } = require("child_process")
const { downloadMediaMessage } = require("@whiskeysockets/baileys")

function resolveBinary(winName, unixName) {
    const local = path.join(__dirname, "..", "bin", winName)
    if (process.platform === "win32" && fs.existsSync(local)) {
        return local
    }
    return unixName
}

const FFMPEG = resolveBinary("ffmpeg.exe", "ffmpeg")

module.exports = {
    name: "grayscale",
    description: "Convert image to black & white using FFmpeg",
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid
        const ctx = msg.message?.extendedTextMessage?.contextInfo
        const quoted = ctx?.quotedMessage

        if (!quoted?.imageMessage) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to an image with `.grayscale`"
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

        const id = crypto.randomBytes(5).toString("hex")
        const inputPath = path.join(tempDir, `gray_in_${id}.png`)
        const outputPath = path.join(tempDir, `gray_out_${id}.jpg`)

        try {
            const imgBuffer = await downloadMediaMessage(
                mediaMsg,
                "buffer",
                {},
                {
                    logger: sock.logger,
                    reuploadRequest: sock.updateMediaMessage
                }
            )

            fs.writeFileSync(inputPath, imgBuffer)

            await new Promise((res, rej) => {
                exec(
                    `"${FFMPEG}" -y -i "${inputPath}" -vf "format=gray" "${outputPath}"`,
                    err => err ? rej(err) : res()
                )
            })

            await sock.sendMessage(jid, {
                image: fs.readFileSync(outputPath)
            })

        } catch (err) {
            console.error("GRAYSCALE ERROR:", err)
            await sock.sendMessage(jid, {
                text: "❌ Failed to convert image."
            })
        } finally {
            try {
                if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath)
            } catch (cleanupErr) {
                console.error("GRAYSCALE CLEANUP ERROR (input):", cleanupErr)
            }
            try {
                if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath)
            } catch (cleanupErr) {
                console.error("GRAYSCALE CLEANUP ERROR (output):", cleanupErr)
            }
        }
    }
}
