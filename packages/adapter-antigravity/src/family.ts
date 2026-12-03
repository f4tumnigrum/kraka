import { createAcpFamily } from "@kraka/adapter-acp";
import { antigravityProfile, antigravitySetup } from "./native";
import { antigravityArgs } from "./translate";

export const antigravityFamily = createAcpFamily({
  family: "antigravity",
  setup: antigravitySetup,
  supports: (r) =>
    !!r.driver.executable && r.driver.endpoint === null && r.driver.historyRoot === null,
  launch: (r) => ({
    args: antigravityArgs(r.driver.args, r.driver.configurationRoot, antigravityProfile),
    profile: antigravityProfile,
  }),
});
