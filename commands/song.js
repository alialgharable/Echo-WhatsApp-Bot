const fs = require('fs')
const path = require('path')
const { runTool } = require('../utils/ffmpeg')

const MAX_QUERY_LENGTH = 200

// Indirection so tests can check the exact arguments without running yt-dlp.
const deps = { runTool }

function formatError(err, stderr) {
    return (
        '❌ *Song download failed*\n\n' +
        '🧨 Error:\n' +
        '```' +
        (err?.message || err?.toString() || 'Unknown error').slice(0, 1000) +
        '```\n\n' +
        '📄 yt-dlp stderr:\n' +
        '```' +
        (stderr || 'No stderr output').slice(0, 1500) +
        '```'
    )
}

module.exports = {
    name: 'song',
    description: 'Search and download a song as MP3',
    requiresMedia: true,

    run: async ({ sock, msg, args }) => {
        const jid = msg.key.remoteJid

        if (!args.length) {
            return sock.sendMessage(jid, {
                text: '❌ Usage: .song <song name>'
            })
        }

        const query = args.join(' ').trim()
        if (query.length > MAX_QUERY_LENGTH) {
            return sock.sendMessage(jid, {
                text: `❌ Song name is too long (max ${MAX_QUERY_LENGTH} characters).`
            })
        }
        const baseName = `song_${Date.now()}`
        const tmpDir = path.join(__dirname, '../tmp')
        const outputTemplate = path.join(tmpDir, `${baseName}.%(ext)s`)

        fs.mkdirSync(tmpDir, { recursive: true })

        await sock.sendMessage(jid, {
            text: '🎵 Searching and downloading...'
        })

        // Argument list, no shell: the search text can never run commands.
        // "--" ends option parsing and the "ytsearch1:" prefix keeps the
        // text from being read as a yt-dlp option (e.g. "--exec").
        const ytdlpArgs = [
            '-x', '--audio-format', 'mp3',
            '--audio-quality', '0',
            '--no-playlist',
            '-o', outputTemplate,
            '--',
            `ytsearch1:${query}`
        ]

        // Awaited, so the command (and its reaction) completes only after the
        // download has been sent or its error reported.
        await new Promise((resolveDone) => deps.runTool(
            'yt-dlp',
            ytdlpArgs,
            {
                windowsHide: true,
                timeout: 1000 * 60 * 3,
                maxBuffer: 1024 * 1024 * 20
            },
            (err, stdout, stderr) => (async () => {

                console.log('YT-DLP STDOUT:\n', stdout)
                console.log('YT-DLP STDERR:\n', stderr)

                if (err) {
                    console.error('SONG ERROR:', err)

                    return sock.sendMessage(jid, {
                        text: formatError(err, stderr)
                    })
                }

                const files = fs.readdirSync(tmpDir)
                const mp3File = files.find(
                    f => f.startsWith(baseName) && f.endsWith('.mp3')
                )

                if (!mp3File) {
                    return sock.sendMessage(jid, {
                        text: '❌ MP3 file not generated.'
                    })
                }

                const fullPath = path.join(tmpDir, mp3File)

                try {
                    await sock.sendMessage(
                        jid,
                        {
                            audio: { url: fullPath },
                            mimetype: 'audio/mpeg'
                        },
                        { quoted: msg }
                    )
                } catch (sendErr) {
                    console.error('SEND AUDIO ERROR:', sendErr)

                    await sock.sendMessage(jid, {
                        text:
                            '❌ Failed to send audio.\n\n' +
                            '```' +
                            (sendErr.message || sendErr.toString()).slice(0, 1500) +
                            '```'
                    })
                } finally {
                    try {
                        fs.unlinkSync(fullPath)
                    } catch {}
                }
            })().catch((e) => console.error('SONG ERROR:', e)).finally(resolveDone)
        ))
    },

    // Exposed for tests
    _deps: deps
}
