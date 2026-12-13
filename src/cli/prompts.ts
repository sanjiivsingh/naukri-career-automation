import readline from "node:readline";
import type readlinePromises from "node:readline/promises";

/**
 * Reads a secret from stdin with visual masking (`*`) on TTY terminals.
 * Never echoes the typed or pasted secret.
 */
export async function promptSecret(
  label: string,
  hasExisting = false,
): Promise<string> {
  const hint = hasExisting ? " [saved - press Enter to keep]" : "";
  const promptText = `${label}${hint}: `;

  if (!process.stdin.isTTY) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await new Promise<string>((resolve) => {
      rl.question(promptText, (val) => {
        rl.close();
        resolve(val.trim());
      });
    });
    return answer;
  }

  return new Promise<string>((resolve) => {
    process.stdout.write(promptText);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();

    let value = "";

    const cleanup = () => {
      stdin.removeListener("data", onData);
      if (!wasRaw) {
        stdin.setRawMode(false);
      }
    };

    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value.trim());
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        // Ignore control chars other than printable
        if (ch.charCodeAt(0) >= 32) {
          value += ch;
          process.stdout.write("*");
        }
      }
    };

    stdin.on("data", onData);
  });
}

export async function promptText(
  rl: readlinePromises.Interface,
  label: string,
  options: {
    defaultValue?: string;
    required?: boolean;
    validate?: (val: string) => string | null;
  } = {},
): Promise<string> {
  const reqTag = options.required ? " (required)" : " (optional)";
  const defTag = options.defaultValue ? ` [${options.defaultValue}]` : "";

  for (;;) {
    const raw = (await rl.question(`${label}${reqTag}${defTag}: `)).trim();
    const val = raw || options.defaultValue || "";

    if (options.required && !val) {
      console.log("  This field is required. Please enter a value.");
      continue;
    }

    if (val && options.validate) {
      const err = options.validate(val);
      if (err) {
        console.log(`  Invalid input: ${err}`);
        continue;
      }
    }

    return val;
  }
}
