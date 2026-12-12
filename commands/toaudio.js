const { runConversion } = require("./convert");

module.exports = {
    name: "toaudio",
    description: "Extract the audio of a replied video as MP3 (add 'voice' for a voice note)",
    requiresMedia: true,

    run: ({ sock, msg, args }) => runConversion({
        sock,
        msg,
        target: String(args[0] || "").toLowerCase() === "voice" ? "voice" : "mp3",
    }),
};
