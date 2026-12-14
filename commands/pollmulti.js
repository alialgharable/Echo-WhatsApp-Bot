const { createPoll } = require("../utils/poll");

module.exports = {
  name: "pollmulti",
  description: "Create a multiple-selection WhatsApp poll",
  ignoreGlobal: true,
  run: async (context) => createPoll({ ...context, multiple: true })
};
