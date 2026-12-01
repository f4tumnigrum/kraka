import { REQUEST_METHODS, type EnvironmentId } from "@kraka/protocol";
import { recordCommand, reject, type CommandContext } from "../store/command-receipts";
import { physicalDirectory } from "./project-directory";
import { installProject } from "./project-registration";

export function registerProject(
  context: CommandContext & { environmentId: EnvironmentId; realPath: string },
) {
  const { transaction, environmentId, commandId } = context;
  if (environmentId !== transaction.writer.environmentId) return reject(commandId, "notFound");
  const physical = physicalDirectory(context.realPath);
  const realPath = physical?.realPath ?? context.realPath;
  return recordCommand(
    context,
    REQUEST_METHODS.registerProject,
    { realPath },
    { kind: "environment", environmentId },
    () => {
      if (!physical) return reject(commandId, "notFound");
      const installed = installProject(transaction.db, environmentId, physical);
      return installed
        ? { kind: "projectRegistered", project: installed.project }
        : reject(commandId, "invalidState");
    },
  );
}
