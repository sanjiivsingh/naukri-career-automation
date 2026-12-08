export function log(message: string): void {
  const ts = new Date().toISOString();
  console.log(`[applyflow ${ts}] ${message}`);
}

export function logWarn(message: string): void {
  const ts = new Date().toISOString();
  console.warn(`[applyflow ${ts}] WARN: ${message}`);
}

export function logError(message: string): void {
  const ts = new Date().toISOString();
  console.error(`[applyflow ${ts}] ERROR: ${message}`);
}
