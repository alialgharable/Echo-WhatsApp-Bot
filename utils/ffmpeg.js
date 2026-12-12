/**
 * FFmpeg / FFprobe discovery and media probing.
 *
 * Resolution order for each binary:
 *   1. FFMPEG_PATH / FFPROBE_PATH environment variables (full path to the executable)
 *   2. <project>/bin/ffmpeg.exe and bin/ffprobe.exe on Windows (bin/ffmpeg elsewhere)
 *   3. the plain command name, looked up on PATH
 *
 * Paths are returned unquoted: they are passed to execFile/spawn, which do not
 * use a shell. (Wrapping them in quotes, as the old soundsticker code did, makes
 * the OS look for a file literally named `"C:\...\ffprobe.exe"` and fail.)
 *
 * ensureFfmpegOnPath() also prepends the directories of absolute binaries to
 * PATH, so libraries that call plain `ffmpeg` / `ffprobe` (wa-sound-sticker,
 * fluent-ffmpeg, exec()-based commands) find the same executables.
 */

const fs = require("fs");
const path = require("path");
const { execFile, spawnSync } = require("child_process");

const PROJECT_BIN = path.join(__dirname, "..", "bin");

function exeName(name) {
    return process.platform === "win32" ? `${name}.exe` : name;
}

function stripQuotes(value) {
    return value.trim().replace(/^"(.*)"$/, "$1");
}

// Only ffmpeg and ffprobe have a configurable path (FFMPEG_PATH / FFPROBE_PATH).
const ENV_KEYS = { ffmpeg: "FFMPEG_PATH", ffprobe: "FFPROBE_PATH" };

/**
 * @param {"ffmpeg"|"ffprobe"|"yt-dlp"} name
 * @param {object} [env]
 * @returns {{ command: string, source: "env"|"bin"|"path" }}
 */
function resolveBinary(name, env = process.env) {
    const envValue = ENV_KEYS[name] ? env[ENV_KEYS[name]] : null;
    if (envValue && envValue.trim()) {
        return { command: stripQuotes(envValue), source: "env" };
    }
    const local = path.join(PROJECT_BIN, exeName(name));
    if (fs.existsSync(local)) {
        return { command: local, source: "bin" };
    }
    return { command: name, source: "path" };
}

let pathPatched = false;

/** Make env/bin binaries visible to code that calls plain `ffmpeg`/`ffprobe`. */
function ensureFfmpegOnPath() {
    if (pathPatched) return;
    pathPatched = true;

    const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    const current = (process.env[key] || "").split(path.delimiter).filter(Boolean);
    const dirs = [];

    for (const name of ["ffprobe", "ffmpeg"]) {
        const { command, source } = resolveBinary(name);
        if (source === "path") continue;
        const dir = path.dirname(command);
        if (!dirs.includes(dir) && !current.includes(dir)) dirs.push(dir);
    }

    if (dirs.length) {
        process.env[key] = [...dirs, ...current].join(path.delimiter);
    }
}

const availabilityCache = new Map();

/**
 * Check that a binary can actually be executed.
 * @returns {{ available: boolean, command: string, source: string, error?: string }}
 */
function checkBinary(name, { refresh = false } = {}) {
    if (!refresh && availabilityCache.has(name)) return availabilityCache.get(name);

    const { command, source } = resolveBinary(name);
    const result = spawnSync(command, ["-version"], { timeout: 10000, windowsHide: true, encoding: "utf8" });
    const info = { available: !result.error && result.status === 0, command, source };
    if (!info.available) {
        info.error = result.error?.code || `exit code ${result.status}`;
    }

    // Only cache success, so installing FFmpeg while the bot runs is picked up.
    if (info.available) availabilityCache.set(name, info);
    return info;
}

class FfprobeUnavailableError extends Error {
    constructor(command, cause) {
        super(`ffprobe could not be started (${command}): ${cause}`);
        this.name = "FfprobeUnavailableError";
        this.code = "FFPROBE_UNAVAILABLE";
    }
}

class InvalidMediaError extends Error {
    constructor(detail) {
        super(`ffprobe could not read the media: ${detail}`);
        this.name = "InvalidMediaError";
        this.code = "INVALID_MEDIA";
    }
}

function runFfprobe(command, args) {
    return new Promise((resolve, reject) => {
        execFile(
            command,
            args,
            { timeout: 15000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
            (err, stdout, stderr) => {
                if (err) {
                    err.stderr = stderr;
                    return reject(err);
                }
                resolve(stdout);
            }
        );
    });
}

/**
 * Inspect a media file's streams and duration with ffprobe.
 *
 * Distinguishes "ffprobe is missing" (FfprobeUnavailableError) and "file is not
 * readable media" (InvalidMediaError) from a genuine "no audio stream" result.
 *
 * @param {string} filePath
 * @returns {Promise<{ hasAudio: boolean, hasVideo: boolean, audioStreams: number, videoStreams: number, durationSec: number, formatName: string|null }>}
 */
async function probeMedia(filePath) {
    const { command } = resolveBinary("ffprobe");
    let stdout;
    try {
        stdout = await runFfprobe(command, [
            "-v", "error",
            "-show_entries", "stream=codec_type:format=duration,format_name",
            "-of", "json",
            filePath,
        ]);
    } catch (err) {
        if (err.code === "ENOENT" || err.code === "EACCES" || err.code === "EPERM") {
            throw new FfprobeUnavailableError(command, err.code);
        }
        const firstLine = String(err.stderr || err.message || "").split(/\r?\n/).find(Boolean) || "unknown error";
        // Never include the temp path in user-facing text; keep only ffprobe's reason.
        throw new InvalidMediaError(firstLine.replace(filePath, "<file>"));
    }

    return parseProbeOutput(stdout);
}

/**
 * Parse `ffprobe -show_entries stream=codec_type:format=duration,format_name -of json` output.
 * @param {string} stdout
 */
function parseProbeOutput(stdout) {
    let parsed;
    try {
        parsed = JSON.parse(stdout);
    } catch {
        throw new InvalidMediaError("unreadable ffprobe output");
    }

    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const audioStreams = streams.filter((s) => s.codec_type === "audio").length;
    const videoStreams = streams.filter((s) => s.codec_type === "video").length;
    const duration = parseFloat(parsed.format?.duration);

    if (!streams.length) {
        throw new InvalidMediaError("no media streams found");
    }

    return {
        hasAudio: audioStreams > 0,
        hasVideo: videoStreams > 0,
        audioStreams,
        videoStreams,
        durationSec: Number.isFinite(duration) && duration > 0 ? duration : 0,
        formatName: parsed.format?.format_name || null,
    };
}

/**
 * Run an external tool with an argument list. No shell is involved, so
 * arguments (paths, user-supplied numbers or text) can never be interpreted
 * as shell syntax. Callback signature matches child_process.exec.
 *
 * @param {"ffmpeg"|"ffprobe"|"yt-dlp"} name
 * @param {string[]} args
 * @param {object} [options] execFile options (timeout, maxBuffer, ...)
 * @param {(err: Error|null, stdout: string, stderr: string) => void} [callback]
 */
function runTool(name, args, options = {}, callback) {
    if (typeof options === "function") {
        callback = options;
        options = {};
    }
    if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) {
        throw new TypeError(`runTool(${name}): args must be an array of strings`);
    }
    ensureFfmpegOnPath();
    const { command } = resolveBinary(name);
    return execFile(
        command,
        args,
        { windowsHide: true, maxBuffer: 20 * 1024 * 1024, timeout: 2 * 60 * 1000, ...options },
        callback || (() => {})
    );
}

/** exec-style wrapper for ffmpeg: runFfmpeg(["-y", "-i", in, out], cb) */
function runFfmpeg(args, options, callback) {
    return runTool("ffmpeg", args, options, callback);
}

/** Promise form: resolves with { stdout, stderr }, rejects with the error (stderr attached). */
function runToolAsync(name, args, options = {}) {
    return new Promise((resolve, reject) => {
        runTool(name, args, options, (err, stdout, stderr) => {
            if (err) {
                err.stderr = stderr;
                return reject(err);
            }
            resolve({ stdout, stderr });
        });
    });
}

module.exports = {
    resolveBinary,
    runTool,
    runFfmpeg,
    runToolAsync,
    parseProbeOutput,
    ensureFfmpegOnPath,
    checkBinary,
    probeMedia,
    FfprobeUnavailableError,
    InvalidMediaError,
};
