const yts = require("yt-search/dist/yt-search.min.js")
const fs = require("fs")
const path = require("path")
const { runTool } = require("../utils/ffmpeg")

const YOUTUBE_HOSTS = new Set([
    "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"
])

/**
 * Return a normalized YouTube URL, or null when the text is not an
 * http(s) link to a YouTube host.
 */
function parseYouTubeUrl(text) {
    let url
    try {
        url = new URL(text)
    } catch {
        return null
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null
    if (url.username || url.password) return null
    return url.toString()
}

// Indirection so tests can check arguments without running yt-dlp or searching.
const deps = { runTool, search: (q) => yts(q) }

module.exports = {
    name: "yt",
    description: "Download YouTube video",
    requiresMedia: true,

    run: async ({ sock, msg, args }) => {
        const jid = msg.key.remoteJid

        if (!args.length) {
            return sock.sendMessage(jid, {
                text:
                    "❌ Usage:\n" +
                    ".yt <link | search> [quality]\n" +
                    "Examples:\n" +
                    ".yt cats\n" +
                    ".yt cats 480\n" +
                    ".yt https://youtu.be/... 1080"
            })
        }

        let quality = 720
        if (/^\d{3,4}$/.test(args[args.length - 1])) {
            quality = Math.min(2160, Math.max(144, parseInt(args.pop(), 10)))
        }

        let query = args.join(" ")
        let url = query
        let title = "YouTube video"

        const looksLikeLink = /youtube\.com|youtu\.be|:\/\//i.test(query)
        if (looksLikeLink) {
            url = parseYouTubeUrl(query)
            if (!url) {
                return sock.sendMessage(jid, {
                    text: "❌ That is not a valid YouTube link. Send a link like https://youtu.be/... or search words."
                })
            }
            try {
                const info = await deps.search(url)
                if (info?.videos?.length) {
                    title = info.videos[0].title
                }
            } catch {
                // Title lookup is cosmetic; the download can still proceed.
            }
        } else {
            // 🔍 Search if not a link
            const search = await deps.search(query)
            if (!search.videos.length) {
                return sock.sendMessage(jid, { text: "❌ No results found." })
            }

            const video = search.videos[0]
            url = video.url
            title = video.title
        }

        const tempDir = path.join(__dirname, "../temp")
        fs.mkdirSync(tempDir, { recursive: true })

        const baseName = `yt_${Date.now()}`
        const filePath = path.join(tempDir, `${baseName}.mp4`)

        const formatSelector = `bv*[height<=${quality}]+ba/b`

        await sock.sendMessage(jid, {
            text: "🎥 Downloading video..."
        })

        // Argument list, no shell; "--" ends option parsing before the URL.
        const ytdlpArgs = [
            "-f", formatSelector,
            "--merge-output-format", "mp4",
            "--no-playlist",
            "--no-live-from-start",
            "-o", filePath,
            "--",
            url
        ]

        // Awaited, so the command (and its reaction) completes only after the
        // video has been sent or the failure reported.
        await new Promise((resolveDone) => deps.runTool(
            "yt-dlp",
            ytdlpArgs,
            {
                windowsHide: true,
                timeout: 1000 * 60 * 5,
                maxBuffer: 1024 * 1024 * 50
            },
            (err, stdout, stderr) => (async () => {

                console.log("YT-DLP STDOUT:\n", stdout)
                console.log("YT-DLP STDERR:\n", stderr)

                if (err || !fs.existsSync(filePath)) {
                    console.error("YT ERROR:", err)
                    return sock.sendMessage(jid, {
                        text: "❌ Download failed."
                    })
                }

                const sizeMB = fs.statSync(filePath).size / 1024 / 1024
                const caption = `🎬 ${title}\n📺 ${quality}p`

                try {
                    if (sizeMB <= 15) {
                        await sock.sendMessage(jid, {
                            video: fs.readFileSync(filePath),
                            caption
                        })
                    } else {
                        await sock.sendMessage(jid, {
                            document: fs.readFileSync(filePath),
                            mimetype: "video/mp4",
                            fileName: `youtube-${quality}p.mp4`,
                            caption
                        })
                    }
                } catch (sendErr) {
                    console.error("SEND ERROR:", sendErr)
                    await sock.sendMessage(jid, {
                        text: "❌ Failed to send video."
                    })
                } finally {
                    try {
                        fs.unlinkSync(filePath)
                    } catch { }
                }
            })().catch((e) => console.error("YT ERROR:", e)).finally(resolveDone)
        ))
    },

    // Exposed for tests
    _deps: deps,
    _parseYouTubeUrl: parseYouTubeUrl
}
