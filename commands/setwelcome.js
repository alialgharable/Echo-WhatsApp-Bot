const { configureGroupMessage } = require("../helper_commands/groupMessages");

module.exports = {
  name: "setwelcome",
  description: "Owner: set the welcome message (@user, @group placeholders)",
  ownerOnly: true,
  run: async (context) => configureGroupMessage({ ...context, feature: "welcome", mode: "message" })
};
