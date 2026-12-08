// Fails if any server-only secret value or name appears in the browser bundle (.next/static).
// Prints only variable names, never values. Run after `pnpm build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SECRET_VARS = ["BRAIN_SERVER_SECRET", "AI_API_KEY", "E2E_PASSWORD"];
const FORBIDDEN_TEXT = ["BRAIN_SERVER_SECRET", "AI_API_KEY", "service_role"];
// Supabase secret keys (the SDK itself contains the bare prefix "sb_secret_", so match a real key).
const FORBIDDEN_PATTERNS = [/sb_secret_[A-Za-z0-9_-]{16,}/];

const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(".next/static");
const bundle = files.map((f) => readFileSync(f, "utf8")).join("\n");

let failed = false;
for (const name of SECRET_VARS) {
  const value = process.env[name];
  if (!value) { console.log(`- ${name}: not set, skipped`); continue; }
  const leak = bundle.includes(value);
  failed ||= leak;
  console.log(`${leak ? "✗ LEAK" : "✓ absent"}  value of ${name}`);
}
for (const text of FORBIDDEN_TEXT) {
  const leak = bundle.includes(text);
  failed ||= leak;
  console.log(`${leak ? "✗ FOUND" : "✓ absent"}  text "${text}"`);
}
for (const re of FORBIDDEN_PATTERNS) {
  const leak = re.test(bundle);
  failed ||= leak;
  console.log(`${leak ? "✗ FOUND" : "✓ absent"}  pattern ${re}`);
}
console.log(`Scanned ${files.length} client files.`);
process.exit(failed ? 1 : 0);
