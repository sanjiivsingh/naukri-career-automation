export function log(message: string): void {
  const ts = new Date().toISOString();
  console.log(`[naukri-auto ${ts}] ${message}`);
}

export function logWarn(message: string): void {
  const ts = new Date().toISOString();
  console.warn(`[naukri-auto ${ts}] WARN: ${message}`);
}

export function logError(message: string): void {
  const ts = new Date().toISOString();
  console.error(`[naukri-auto ${ts}] ERROR: ${message}`);
}
