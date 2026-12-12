/**
 * Speech-to-text via Google Gemini (reuses GEMINI_API_KEY; no extra service).
 *
 * Audio is first normalised with FFmpeg to mono 16 kHz Ogg Opus, which keeps
 * a 10-minute recording around 2-3 MB, well under Gemini's 20 MB inline limit.
 */

const fs = require("fs");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { runToolAsync } = require("../utils/ffmpeg");
const config = require("../config");

// Same model as the other AI commands (GEMINI_MODEL in .env).
const DEFAULT_MODEL = config.geminiModel;
const REQUEST_TIMEOUT_MS = 90 * 1000;
const NO_SPEECH = "[NO_SPEECH]";

const PROMPT =
    "Transcribe the speech in this audio verbatim, in the language(s) actually spoken. " +
    "Do not translate, summarise or add commentary. Use normal punctuation and paragraphs. " +
    "If several people speak, start each change of speaker on a new line. " +
    `If there is no intelligible speech, reply exactly ${NO_SPEECH}`;

class TranscriptionError extends Error {
    constructor(code, message, cause) {
        super(message);
        this.name = "TranscriptionError";
        this.code = code;
        if (cause) this.cause = cause;
    }
}

/**
 * Convert any audio/video file to compact speech audio for transcription.
 * @param {string} inputPath
 * @param {string} outputPath  should end in .ogg
 */
async function prepareSpeechAudio(inputPath, outputPath) {
    await runToolAsync("ffmpeg", [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", inputPath,
        "-vn", "-map", "0:a:0",
        "-ac", "1", "-ar", "16000",
        "-c:a", "libopus", "-b:a", "24k",
        "-f", "ogg", outputPath,
    ], { timeout: 3 * 60 * 1000 });
    return outputPath;
}

/**
 * @param {Buffer} audio  Ogg Opus audio
 * @param {{ apiKey: string, model?: string, timeoutMs?: number, client?: object }} options
 * @returns {Promise<{ text: string, noSpeech: boolean }>}
 */
async function transcribeWithGemini(audio, { apiKey, model = DEFAULT_MODEL, timeoutMs = REQUEST_TIMEOUT_MS, client } = {}) {
    if (!apiKey && !client) {
        throw new TranscriptionError("not_configured", "GEMINI_API_KEY is not set");
    }

    const genAI = client || new GoogleGenerativeAI(apiKey);
    const generative = genAI.getGenerativeModel({ model }, { timeout: timeoutMs });

    let result;
    try {
        result = await generative.generateContent(
            [
                { inlineData: { mimeType: "audio/ogg", data: audio.toString("base64") } },
                { text: PROMPT },
            ],
            { timeout: timeoutMs }
        );
    } catch (err) {
        throw new TranscriptionError("api_error", err?.message || "Gemini request failed", err);
    }

    let text = "";
    try {
        text = String(result?.response?.text?.() || "").trim();
    } catch (err) {
        // e.g. response blocked by safety filters
        throw new TranscriptionError("blocked", "Gemini returned no transcript", err);
    }

    if (!text || text.includes(NO_SPEECH)) {
        return { text: "", noSpeech: true };
    }
    return { text, noSpeech: false };
}

/** Convert, read and transcribe a prepared temp file. */
async function transcribeFile(inputPath, workspace, options) {
    const speechPath = workspace.file("speech.ogg");
    await prepareSpeechAudio(inputPath, speechPath);
    const audio = fs.readFileSync(speechPath);
    return transcribeWithGemini(audio, options);
}

module.exports = {
    DEFAULT_MODEL,
    NO_SPEECH,
    TranscriptionError,
    prepareSpeechAudio,
    transcribeWithGemini,
    transcribeFile,
};
