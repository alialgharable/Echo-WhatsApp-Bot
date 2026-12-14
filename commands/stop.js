const { exec } = require("child_process");
const stopMessages = [
  "🛑 Alright, I’m clocking out. See you later 👋",
  "😴 Going offline. Don’t miss me too much.",
  "⚰️ I regret nothing. Goodbye.",
  "🕯 Gone but not forgotten (until restart).",
  "🙄 Fine. I’ll stop. But this isn’t over.",
  "🚪 I’m leaving. (Slammed the door behind me.)",
  "🔌 Power cord removed emotionally.",
  "💾 Saving nothing… shutting down.",
  "🛑 Process terminated with extreme prejudice.",
];

// Indirection so tests never stop a real pm2 daemon or the test process.
const deps = {
  exec,
  exit: (code) => process.exit(code),
  isPm2: () => process.env.pm_id !== undefined,
};

module.exports = {
  name: "stop",
  description: "Stops the bot",
  ownerOnly: true,
  // Ends the process, so react before running (see utils/commandReactions.js).
  reactBeforeRun: true,

  run: async ({ sock, msg }) => {
    // Reply first: once pm2 is killed the bot can no longer send anything.
    await sock.sendMessage(msg.key.remoteJid, {
      text: stopMessages[Math.floor(Math.random() * stopMessages.length)],
    });

    if (deps.isPm2()) {
      // Under pm2 a plain exit would be restarted automatically.
      deps.exec("pm2 kill");
    } else {
      deps.exit(0);
    }
  },

  _deps: deps,
};
