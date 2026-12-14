const { listGroups } = require("../helper_commands/groupTarget");

const MAX_LISTED = 100;

module.exports = {
  name: "groups",
  description: "List Echo's groups with numbers for configuring them from a private chat",
  ownerOnly: true,

  run: async ({ sock, msg }) => {
    const jid = msg.key.remoteJid;
    let groups;
    try {
      groups = await listGroups(sock);
    } catch (err) {
      console.error("GROUPS LIST ERROR:", err?.message || err);
      return sock.sendMessage(jid, { text: "❌ Could not load Echo's group list. Please try again." });
    }
    if (!groups.length) {
      return sock.sendMessage(jid, { text: "ℹ️ Echo is not in any groups yet." });
    }

    const lines = groups.slice(0, MAX_LISTED).map((g, i) => `#${i + 1}  ${g.subject} (${g.size} members)`);
    const more = groups.length > MAX_LISTED ? `\n…and ${groups.length - MAX_LISTED} more (use the group ID).` : "";
    return sock.sendMessage(jid, {
      text: "👥 *Echo's groups*\n\n" + lines.join("\n") + more +
            "\n\nUse the number before a setting, e.g. `.welcome #1 on`, `.antilink #2 status`."
    }, { quoted: msg });
  }
};
