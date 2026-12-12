/**
 * Google Gemini provider for the shared AI service.
 * Provider-specific code lives only here; commands use services/ai.
 */

const { GoogleGenerativeAI } = require("@google/generative-ai");
const { AIError } = require("./errors");

/**
 * @param {{ apiKey: string, model: string, client?: object }} options
 */
function createGeminiProvider({ apiKey, model, client } = {}) {
    const genAI = client || (apiKey ? new GoogleGenerativeAI(apiKey) : null);

    return {
        name: "gemini",
        model,

        /**
         * @param {{ system: string, prompt: string, json?: boolean, maxOutputTokens?: number,
         *           temperature?: number, timeoutMs: number }} request
         * @returns {Promise<string>} raw model text
         */
        async generate({ system, prompt, json = false, maxOutputTokens = 2048, temperature = 0.3, timeoutMs }) {
            if (!genAI) throw new AIError("not_configured", "GEMINI_API_KEY is not set");

            const generative = genAI.getGenerativeModel(
                {
                    model,
                    systemInstruction: system,
                    generationConfig: {
                        maxOutputTokens,
                        temperature,
                        ...(json ? { responseMimeType: "application/json" } : {}),
                    },
                },
                { timeout: timeoutMs }
            );

            let result;
            try {
                result = await generative.generateContent(
                    { contents: [{ role: "user", parts: [{ text: prompt }] }] },
                    { timeout: timeoutMs }
                );
            } catch (err) {
                throw classifyError(err);
            }

            const candidate = result?.response?.candidates?.[0];
            if (result?.response?.promptFeedback?.blockReason || candidate?.finishReason === "SAFETY") {
                throw new AIError("blocked", "response blocked by safety filters");
            }

            let text;
            try {
                text = result.response.text();
            } catch (err) {
                throw new AIError("blocked", "no text in response", err);
            }
            if (!text || !text.trim()) throw new AIError("empty", "empty response");
            return text;
        },
    };
}

function classifyError(err) {
    const status = err?.status || err?.response?.status;
    const message = String(err?.message || err);
    if (status === 429) return new AIError("rate_limited", message, err);
    if (status === 400 && /api key/i.test(message)) return new AIError("not_configured", message, err);
    if (status === 401 || status === 403) return new AIError("denied", message, err);
    if (status === 404) return new AIError("model_unavailable", message, err);
    if (status >= 500) return new AIError("unavailable", message, err);
    if (err?.name === "AbortError" || /time[sd]? ?out|abort/i.test(message)) return new AIError("timeout", message, err);
    if (/fetch failed|ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network/i.test(message)) return new AIError("network", message, err);
    return new AIError("failed", message, err);
}

module.exports = { createGeminiProvider, classifyError };
