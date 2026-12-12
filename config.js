/**
 * Echo configuration.
 *
 * Loads `.env` from the project folder (not the current working directory, so
 * it also works when started through pm2 or from another folder) and exposes
 * the parsed values. Nothing here ever prints a secret value.
 *
 * Variables (see .env.example and SETUP.md):
 *   OWNERS            recommended  Comma-separated owner phone numbers, digits with country code.
 *   GEMINI_API_KEY    optional     Enables the AI commands: .ask<botname> (default .askecho), .transcribe,
 *                                  .explain, .translate, .write, .summarize.
 *   GEMINI_MODEL      optional     Gemini model name (default gemini-2.5-flash-lite).
 *   REMOVE_BG_API_KEY optional     Enables .background and ".sticker nobg" (background removal).
 *   FFMPEG_PATH       optional     Full path to ffmpeg(.exe) if it is not on PATH or in ./bin.
 *   FFPROBE_PATH      optional     Full path to ffprobe(.exe) if it is not on PATH or in ./bin.
 */

const path = require("path");

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-lite";

require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

/**
 * Parse the OWNERS value into a list of normalized digit strings.
 * Accepts "+961 70 123 456", "96170123456", "96170123456@s.whatsapp.net".
 * @param {string|undefined} raw
 * @returns {{ owners: string[], invalid: string[] }}
 */
function parseOwners(raw) {
  const owners = [];
  const invalid = [];
  if (!raw) return { owners, invalid };

  for (const entry of String(raw).split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const withoutDomain = trimmed.replace(/@s\.whatsapp\.net$/i, "");
    // Allow common phone formatting characters, nothing else.
    if (!/^\+?[\d\s\-().]+$/.test(withoutDomain)) {
      invalid.push(trimmed);
      continue;
    }

    let digits = withoutDomain.replace(/\D/g, "");
    // "00" is the international dialling prefix in many countries, same as "+".
    if (digits.startsWith("00")) digits = digits.slice(2);
    // E.164 numbers are at most 15 digits; anything under 7 cannot be a full
    // international number.
    if (digits.length < 7 || digits.length > 15 || digits.startsWith("0")) {
      invalid.push(trimmed);
      continue;
    }

    if (!owners.includes(digits)) owners.push(digits);
  }

  return { owners, invalid };
}

function readKey(name) {
  const value = process.env[name];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

const parsedOwners = parseOwners(process.env.OWNERS);

const config = {
  owners: parsedOwners.owners,

  globalOwnerOnly: false,
  globalGroupOnly: false,

  geminiApiKey: readKey("GEMINI_API_KEY"),
  geminiModel: readKey("GEMINI_MODEL") || DEFAULT_GEMINI_MODEL,

  REMOVE_BG_API_KEY: readKey("REMOVE_BG_API_KEY"),

  autovoice: false,
};

/**
 * Check the configuration and describe problems without exposing secrets.
 * @returns {{ errors: string[], warnings: string[], features: object }}
 */
function validateConfig() {
  const errors = [];
  const warnings = [];

  if (parsedOwners.invalid.length) {
    errors.push(
      `OWNERS contains ${parsedOwners.invalid.length} invalid entr${parsedOwners.invalid.length === 1 ? "y" : "ies"}. ` +
      "Use full international numbers (country code + number, digits only), separated by commas, " +
      "for example OWNERS=96170123456,447911123456"
    );
  }

  if (!config.owners.length) {
    warnings.push(
      "OWNERS is empty: only the WhatsApp account the bot is logged in as can use owner-only commands " +
      "(.mediaon, .mediaoff, .stop, .restart, .setprefix, ...)."
    );
  }

  const features = {
    gemini: Boolean(config.geminiApiKey),
    removeBg: Boolean(config.REMOVE_BG_API_KEY),
  };

  if (!features.gemini) {
    warnings.push("GEMINI_API_KEY is not set: the AI commands (.askecho, .transcribe, .explain, .translate, .write, .summarize) are disabled.");
  }
  if (!features.removeBg) {
    warnings.push(
      "REMOVE_BG_API_KEY is not set: .background and \".sticker nobg\" (background removal) are disabled."
    );
  }

  return { errors, warnings, features };
}

/**
 * Print a short, secret-free summary of the configuration.
 * @returns {boolean} false when there are fatal configuration errors
 */
function reportConfig(logger = console) {
  const { errors, warnings, features } = validateConfig();
  const onOff = (v) => (v ? "configured" : "not set");

  logger.log("⚙️  Configuration:");
  logger.log(`   OWNERS:            ${config.owners.length} number(s)`);
  logger.log(`   GEMINI_API_KEY:    ${onOff(features.gemini)}`);
  logger.log(`   REMOVE_BG_API_KEY: ${onOff(features.removeBg)}`);

  for (const w of warnings) logger.warn(`⚠️  ${w}`);
  for (const e of errors) logger.error(`❌ ${e}`);

  return errors.length === 0;
}

module.exports = config;

// Non-enumerable so code that spreads/iterates the config only sees settings.
Object.defineProperties(module.exports, {
  parseOwners: { value: parseOwners },
  validateConfig: { value: validateConfig },
  reportConfig: { value: reportConfig },
});
