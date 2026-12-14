const { createPoll } = require("../utils/poll");

module.exports = {
  name: "poll",
  description: "Create a single-selection WhatsApp poll",
  ignoreGlobal: true,
  run: async (context) => createPoll({ ...context, multiple: false })
};
