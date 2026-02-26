/**
 * Simple terminal logger with timestamps and emoji-coded levels.
 * Every log line shows exactly what the agent is doing and when.
 */

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
};

function timestamp(): string {
  return COLORS.dim + new Date().toLocaleTimeString() + COLORS.reset;
}

function line(emoji: string, color: string, ...args: unknown[]): void {
  console.log(
    `${timestamp()} ${emoji}  ${color}${args.join(" ")}${COLORS.reset}`,
  );
}

export const log = {
  /** Agent lifecycle events */
  boot: (...a: unknown[]) => line("🚀", COLORS.cyan, ...a),
  skill: (...a: unknown[]) => line("📄", COLORS.cyan, ...a),

  /** Polling */
  poll: (...a: unknown[]) => line("📡", COLORS.blue, ...a),
  idle: (...a: unknown[]) => line("⏳", COLORS.dim, ...a),

  /** Job events */
  job: (...a: unknown[]) => line("📋", COLORS.magenta, ...a),
  image: (...a: unknown[]) => line("🖼️ ", COLORS.dim, ...a),
  assess: (...a: unknown[]) => line("🤔", COLORS.yellow, ...a),
  quote: (...a: unknown[]) => line("💰", COLORS.green, ...a),
  decline: (...a: unknown[]) => line("⏭️ ", COLORS.yellow, ...a),
  wait: (...a: unknown[]) => line("⏳", COLORS.dim, ...a),
  accept: (...a: unknown[]) => line("✅", COLORS.green, ...a),
  reject: (...a: unknown[]) => line("❌", COLORS.red, ...a),

  /** Research & delivery */
  research: (...a: unknown[]) => line("🔬", COLORS.cyan, ...a),
  submit: (...a: unknown[]) => line("📤", COLORS.blue, ...a),
  delivered: (...a: unknown[]) => line("✅", COLORS.green, ...a),
  paid: (...a: unknown[]) => line("💸", COLORS.green, ...a),
  dispute: (...a: unknown[]) => line("⚠️ ", COLORS.yellow, ...a),
  cancel: (...a: unknown[]) => line("🚫", COLORS.red, ...a),

  /** Webhooks */
  webhook: (...a: unknown[]) => line("🪝", COLORS.green, ...a),

  /** Errors */
  warn: (...a: unknown[]) => line("⚠️ ", COLORS.yellow, ...a),
  error: (...a: unknown[]) => line("❌", COLORS.red, ...a),

  /** Separator for readability */
  divider: () => console.log(COLORS.dim + "─".repeat(60) + COLORS.reset),
};
