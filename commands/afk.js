const {
  DEFAULT_REASON,
  setAfkStatus,
  clearAfkStatus,
  getOwnerAfkSettings
} = require("../helper_commands/afkStore");
const { getSenderJid } = require("../utils/afk");

module.exports = {
  name: "afk",
  description: "Set or clear the bot owner's AFK status",
  ownerOnly: true,
  primaryOwnerOnly: true,
  ignoreGlobal: true,
  run: async ({ sock, msg, args, filePath, messagesFilePath }) => {
    const jid = await getSenderJid(sock, msg);
    if (!jid) {
      return sock.sendMessage(msg.key.remoteJid, { text: "❌ I could not identify your WhatsApp account." });
    }

    if (args[0]?.toLowerCase() === "off" && args.length === 1) {
      const cleared = await clearAfkStatus(jid, filePath);
      return sock.sendMessage(msg.key.remoteJid, {
        text: cleared ? "✅ Your AFK status has been cleared." : "You were not marked AFK."
      }, { quoted: msg });
    }

    const settings = await getOwnerAfkSettings(jid, messagesFilePath);
    const reason = args.join(" ").trim() ||
      (settings.selected ? settings.messages[settings.selected - 1] : null) || DEFAULT_REASON;
    await setAfkStatus(jid, reason, filePath);
    return sock.sendMessage(msg.key.remoteJid, {
      text: `✅ You are now marked AFK. Reason: ${reason}`
    }, { quoted: msg });
  }
};
