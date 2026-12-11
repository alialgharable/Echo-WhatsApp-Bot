const fs = require("fs");
const path = require("path");
const ffmpeg = require("fluent-ffmpeg");
const gTTS = require("gtts");

function resolveBinary(winName, unixName) {
    const local = path.join(__dirname, "..", "bin", winName);
    if (process.platform === "win32" && fs.existsSync(local)) {
        return local;
    }
    return unixName;
}


const FFMPEG = resolveBinary("ffmpeg.exe", "ffmpeg");
ffmpeg.setFfmpegPath(FFMPEG);

function cleanText(text) {
    return text
        .replace(/https?:\/\/\S+/gi, "")
        .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "")
        .replace(/[*_~`>|#]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

async function googleTTS(text, out) {
    const gtts = new gTTS(text, "en");
    await new Promise((res, rej) => {
        gtts.save(out, err => err ? rej(err) : res());
    });
}

async function maybeAutoVoice(sock, jid, text, options = {}) {
    const {
        enabled = false
    } = options;

    if (!enabled) return;

    const clean = cleanText(text);
    if (!clean) return;

    const tempDir = path.join(__dirname, "../temp");
    fs.mkdirSync(tempDir, { recursive: true });

    const mp3 = path.join(tempDir, `av_${Date.now()}.mp3`);
    const opus = path.join(tempDir, `av_${Date.now()}.opus`);

    await googleTTS(clean, mp3);

    await new Promise((res, rej) => {
        ffmpeg(mp3)
            .audioFrequency(48000)
            .audioChannels(1)
            .audioCodec("libopus")
            .format("ogg")
            .save(opus)
            .on("end", res)
            .on("error", rej);
    });

    await sock.sendMessage(jid, {
        audio: fs.readFileSync(opus),
        mimetype: "audio/ogg; codecs=opus",
        ptt: true
    });

    [mp3, opus].forEach(f => fs.existsSync(f) && fs.unlinkSync(f));
}

module.exports = { maybeAutoVoice };
