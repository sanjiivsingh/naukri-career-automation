export function log(message: string): void {
  const ts = new Date().toISOString();
  console.log(`[naukri-career-automation ${ts}] ${message}`);
}

export function logWarn(message: string): void {
  const ts = new Date().toISOString();
  console.warn(`[naukri-career-automation ${ts}] WARN: ${message}`);
}

export function logError(message: string): void {
  const ts = new Date().toISOString();
  console.error(`[naukri-career-automation ${ts}] ERROR: ${message}`);
}
