const { GoogleGenerativeAI } = require("@google/generative-ai");
const { maybeAutoVoice } = require("../utils/maybeAutoVoice");
const config = require("../config");
const settings = require("../helper_commands/settings");
const memory = require("../helper_commands/memory");
const cooldown = require("../helper_commands/cooldown");

function getSenderNumber(msg) {
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const senderNumber = senderJid?.replace(/\D/g, "");
  return senderNumber;
}

module.exports = {
  name: `ask${settings.botName.toLocaleLowerCase()}`,
  description: `Ask ${settings.botName} a question(it is a LIMITED feature)`,

  run: async ({ sock, msg, args }) => {
    if (!args.length) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: `❌ Usage: .ask${settings.botName.toLocaleLowerCase()} <question>`,
      });
    }

    if (!config.geminiApiKey) {
      return sock.sendMessage(msg.key.remoteJid, {
        text:
          `❌ ${settings.botName}'s AI chat is not configured.\n\n` +
          "The bot owner needs to set GEMINI_API_KEY in the .env file and restart the bot.",
      });
    }

    const number = getSenderNumber(msg);
    const userQuestion = args.join(" ");

    try {
      const userState = memory.getUserState(number);

      const cooldownStatus = cooldown.checkGlobalCooldown();

      if (cooldownStatus.blocked) {
        return sock.sendMessage(msg.key.remoteJid, {
          text: `⏳ ${settings.botName} is cooling down.\nPlease wait ${cooldown.formatTime(
            cooldownStatus.remainingMs
          )}.`,
        });
      }

      const genAI = new GoogleGenerativeAI(config.geminiApiKey);

      const model = genAI.getGenerativeModel({
        model: config.geminiModel,
        systemInstruction: userState.systemSent
          ? undefined
          : memory.SYSTEM_PROMPT,
      });

      const contents = memory.buildContents(userState.history, userQuestion);

      const result = await model.generateContent({ contents });
      const reply = result.response.text();

      // Save memory
      memory.updateUserHistory(number, "user", userQuestion);
      memory.updateUserHistory(number, "model", reply);
      cooldown.updateGlobalCooldown();

      if (!userState.systemSent) {
        memory.markSystemSent(number);
      }

      await sock.sendMessage(msg.key.remoteJid, {
        text: `🤖 *${settings.botName}:*\n\n${reply}`,
      });
      await maybeAutoVoice(
        sock,
        msg.key.remoteJid,
        reply,
        {
          enabled: config.autovoice
        }
      );
    } catch (err) {
      console.error("GEMINI ERROR:", err);
      // Reply keeps its "🤖 Echo:" format, so mark the command failed explicitly (❌ reaction).
      sock.markCommandFailed?.();

      await sock.sendMessage(msg.key.remoteJid, {
        text: `🤖 *${settings.botName}:*\n\n${memory.handleGeminiError(err)}`,
      });
    }
  },
};
