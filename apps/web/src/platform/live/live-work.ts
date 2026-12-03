import {
  type AccountQuota,
  type Catalog,
  type Connection,
  disconnected,
  emptyCatalog,
} from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { WorkClient } from "../contract";
import type { EnvironmentLink } from "./link";
import { notConnected } from "./refusals";

export type WorkPart = Omit<
  WorkClient,
  "openThread" | "listFiles" | "searchFiles" | "projectBranches"
>;

export function workClient(_link: EnvironmentLink): WorkPart {
  return {
    connection: new Store<Connection>({ ...disconnected, problem: "local.client.offline" }),
    catalog: new Store<Catalog>(emptyCatalog),
    quotas: new Store<readonly AccountQuota[]>([]),
    refreshQuota: notConnected,
    usageHistory: notConnected,
    startThread: notConnected,
    addProject: notConnected,
    openScratch: notConnected,
  };
}
