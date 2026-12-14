const { getOwnerAfkSettings } = require("../helper_commands/afkStore");
const { getSenderJid } = require("../utils/afk");

module.exports = {
  name: "afklist",
  description: "List the bot owner's saved AFK messages",
  ownerOnly: true,
  primaryOwnerOnly: true,
  ignoreGlobal: true,
  run: async ({ sock, msg, messagesFilePath }) => {
    const jid = await getSenderJid(sock, msg);
    if (!jid) {
      return sock.sendMessage(msg.key.remoteJid, { text: "❌ I could not identify your WhatsApp account." }, { quoted: msg });
    }

    const settings = await getOwnerAfkSettings(jid, messagesFilePath);
    if (!settings.messages.length) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: "You have no saved AFK messages. Add one with `.afkadd <message>`."
      }, { quoted: msg });
    }

    const lines = settings.messages.map((message, index) =>
      `${index + 1}. ${message}${settings.selected === index + 1 ? " (selected)" : ""}`
    );
    return sock.sendMessage(msg.key.remoteJid, {
      text: `📝 Your saved AFK messages:\n${lines.join("\n")}\nUse .afk<number> to activate one.`
    }, { quoted: msg });
  }
};
