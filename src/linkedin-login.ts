import { loginLinkedInInteractive } from "./linkedin.js";
import { ensureAppPaths, getAppPaths } from "./storage/storage-manager.js";

async function main(): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  await loginLinkedInInteractive(paths.state);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
