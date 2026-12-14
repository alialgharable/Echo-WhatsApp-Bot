const { configureGroupMessage } = require("../helper_commands/groupMessages");

module.exports = {
  name: "goodbye",
  description: "Owner: turn goodbye messages on/off (.goodbye [#group] on|off)",
  ownerOnly: true,
  run: async (context) => configureGroupMessage({ ...context, feature: "goodbye", mode: "toggle" })
};
