const fs = require("fs");
const path = require("path");

const { globalOwnerOnly, globalGroupOnly } = require("../config");
const { isOwner, isPrimaryOwner } = require("../helper_commands/owners");
const { prefix } = require("../helper_commands/settings");
const { saveMessage } = require("../messagestore");
const { isMediaEnabled } = require("../helper_commands/mediaMode");
const { getQuoted } = require("../utils/messageUtils");

const commands = {};

const commandFiles = fs.readdirSync(path.join(__dirname, "../commands"))
  .filter(f => f.endsWith(".js"));
for (const file of commandFiles) {
  const command = require(`../commands/${file}`);
  commands[command.name] = command;
}

function isGroup(msg) {
  return msg.key.remoteJid.endsWith("@g.us");
}

function getText(msg) {
  if (!msg.message) return null;
  const m = msg.message;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.ephemeralMessage?.message) {
    return getText({ message: m.ephemeralMessage.message });
  }
  if (m.viewOnceMessage?.message) {
    return getText({ message: m.viewOnceMessage.message });
  }
  return null;
}

module.exports = async (sock, msg, commandOptions = {}) => {
  if (!msg || !msg.key) return;
  if (msg.key.remoteJid === "status@broadcast") return;

  const text = getText(msg);
  if (!text) return;

  const ts =
    msg.messageTimestamp?.low ??
    msg.messageTimestamp;

  if (ts && !text.startsWith(prefix)) {
    await saveMessage(
      sock,
      msg,
      text,
      ts,
      msg.pushName
    );
  }

  if (!text.startsWith(prefix)) return;

  const args = text.slice(prefix.length).trim().split(/\s+/);
  const commandName = args.shift().toLowerCase();

  let command = commands[commandName];
  let selection;
  if (!command) {
    const afkSelection = commandName.match(/^afk(\d+)$/);
    if (afkSelection) {
      command = commands.afkN;
      selection = afkSelection[1];
    }
  }
  if (!command) return;

  // Media mode check - must run BEFORE any command execution
  // This prevents any media downloads, external requests, or processing
  if (command.requiresMedia && !isMediaEnabled()) {
    return sock.sendMessage(msg.key.remoteJid, {
      text: "❌ Media processing is currently DISABLED.\n\n" +
            "This command requires downloading or processing media, which is " +
            "currently blocked.\n\n" +
            "An owner can re-enable media mode with `.mediaon`."
    });
  }

  // View Once protection for every media command: View Once media is never
  // downloaded, converted (stickers, effects, ...) or resent. Commands that
  // resend media also check this themselves.
  if (command.requiresMedia && getQuoted(msg)?.viewOnce) {
    return sock.sendMessage(msg.key.remoteJid, {
      text: "🔒 That is *View Once* media.\n\n" +
            "View Once media is private by design, so Echo will not download, convert or resend it."
    });
  }

  if (!command.ignoreGlobal) {
    if (globalOwnerOnly && !(await isOwner(sock, msg))) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: "❌ Commands are restricted to bot owners.",
      });
    }

    if (globalGroupOnly && !isGroup(msg)) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: "❌ Commands can only be used in groups.",
      });
    }
  }

  if (command.primaryOwnerOnly && !(await isPrimaryOwner(sock, msg))) {
    return sock.sendMessage(msg.key.remoteJid, {
      text: "❌ This command is restricted to Echo’s primary owner."
    });
  }

  if (command.ownerOnly && !(await isOwner(sock, msg))) {
    return sock.sendMessage(msg.key.remoteJid, {
      text: "❌ This command is owner-only.",
    });
  }

  if (command.groupOnly && !isGroup(msg)) {
    return sock.sendMessage(msg.key.remoteJid, {
      text: "❌ This command can only be used in groups.",
    });
  }

  try {
    await command.run({ ...commandOptions, sock, msg, args, selection });
  } catch (err) {
    console.error("COMMAND ERROR:", err);
  }
};
