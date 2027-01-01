import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract } from "./contract";
import { createStatsCollector } from "./lib/collectors";

const collector = createStatsCollector();

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    sample: async (input, context) => collector.sample(input, context.signal),
  },
});
