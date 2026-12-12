/**
 * Normalised AI errors. `code` is stable for code and tests; userMessage is
 * safe to show in chat (never contains keys, prompts or raw provider text).
 */

const USER_MESSAGES = {
    not_configured: "❌ AI features are not configured.\n\nThe bot owner needs to set GEMINI_API_KEY in the .env file and restart the bot.",
    input_too_long: "❌ That text is too long for this command.",
    input_empty: "❌ There is no text to work with.",
    cooldown: "⏳ Please wait a moment before using AI commands again.",
    rate_limited: "🚦 The AI service is receiving too many requests right now. Please try again in a minute.",
    denied: "🔒 The AI service refused the request (quota or access problem). Please tell the bot owner.",
    model_unavailable: "⚠️ The configured AI model is not available. The bot owner should check GEMINI_MODEL.",
    unavailable: "⚠️ The AI service is temporarily unavailable. Please try again shortly.",
    timeout: "⌛ The AI service took too long to answer. Please try again with shorter text.",
    network: "🌐 Could not reach the AI service. Please check the bot's internet connection.",
    blocked: "❌ The AI service declined to answer this request.",
    empty: "❌ The AI service returned an empty answer. Please try again.",
    bad_response: "❌ The AI service returned an unexpected answer. Please try again.",
    failed: "❌ The AI request failed. Please try again later.",
};

class AIError extends Error {
    /**
     * @param {keyof USER_MESSAGES} code
     * @param {string} [detail] internal detail for logs
     * @param {Error} [cause]
     */
    constructor(code, detail, cause) {
        super(detail || code);
        this.name = "AIError";
        this.code = code;
        this.userMessage = USER_MESSAGES[code] || USER_MESSAGES.failed;
        if (cause) this.cause = cause;
    }
}

module.exports = { AIError, USER_MESSAGES };
