const { downloadMediaMessage } = require("@whiskeysockets/baileys")
const { runFfmpeg } = require("../utils/ffmpeg")
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")

module.exports = {
    name: "trim",
    description: "Trim audio by time (seconds)",
    requiresMedia: true,

    run: async ({ sock, msg, args }) => {
        const jid = msg.key.remoteJid
        const ctx = msg.message?.extendedTextMessage?.contextInfo

        if (!ctx?.quotedMessage?.audioMessage) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to an audio with `.trim <start> <end>`"
            })
        }

        if (args.length < 2) {
            return sock.sendMessage(jid, {
                text: "❌ Usage: `.trim <start> <end>`\nExample: `.trim 5 12`"
            })
        }

        const start = parseFloat(args[0])
        const end = parseFloat(args[1])

        if (isNaN(start) || isNaN(end) || start < 0 || end <= start) {
            return sock.sendMessage(jid, {
                text: "❌ Invalid time range"
            })
        }

        const tempDir = path.join(__dirname, "../temp")
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir)

        const id = crypto.randomBytes(5).toString("hex")
        const input = path.join(tempDir, `trim-in-${id}.mp3`)
        const output = path.join(tempDir, `trim-out-${id}.mp3`)

        const mediaMsg = {
            key: {
                remoteJid: jid,
                fromMe: false,
                id: ctx.stanzaId,
                participant: ctx.participant
            },
            message: ctx.quotedMessage
        }

        try {
            const buffer = await downloadMediaMessage(
                mediaMsg,
                "buffer",
                {},
                {
                    logger: sock.logger,
                    reuploadRequest: sock.updateMediaMessage
                }
            )

            fs.writeFileSync(input, buffer)

            await new Promise((res, rej) => {
                runFfmpeg(["-y", "-i", input, "-ss", String(start), "-to", String(end), "-c", "copy", output],
                    async (err) => {
                        if (err) rej(err)
                        else {
                            await sock.sendMessage(jid, {
                                audio: fs.readFileSync(output),
                                mimetype: "audio/mpeg"
                            })
                            res()
                        }
                    }
                )
            })

        } catch (e) {
            console.error("TRIM ERROR:", e)
            await sock.sendMessage(jid, {
                text: "❌ Failed to trim audio"
            })
        } finally {
            try {
                if (fs.existsSync(input)) fs.unlinkSync(input)
            } catch (cleanupErr) {
                console.error("TRIM CLEANUP ERROR (input):", cleanupErr)
            }
            try {
                if (fs.existsSync(output)) fs.unlinkSync(output)
            } catch (cleanupErr) {
                console.error("TRIM CLEANUP ERROR (output):", cleanupErr)
            }
        }
    }
}
