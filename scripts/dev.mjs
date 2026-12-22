#!/usr/bin/env node
/**
 * Runs LendLoop locally with one command: `pnpm dev:all`.
 *
 * It starts what `pnpm dev:convex`, `docker compose up` and `pnpm dev` would,
 * and does the wiring that the README's manual setup describes:
 *   - creates .env.local and n8n/.env, generating the n8n secrets;
 *   - creates the Clerk JWT template "convex" if the Clerk app has none;
 *   - sets the Convex deployment env vars (issuer, webhook URL, secrets);
 *   - imports and publishes the n8n workflows whenever n8n/workflows changes;
 *   - loads the demo data.
 * Every step is safe to repeat. Secrets go through files and stdin, never
 * through command lines or the terminal.
 *
 * Needs Node 24+, pnpm, Docker (for n8n) and Clerk development keys in
 * .env.local. Runs on macOS and Linux; on Windows, use WSL 2.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_ENV = path.join(ROOT, ".env.local");
const N8N_ENV = path.join(ROOT, "n8n", ".env");
const WORKFLOWS_DIR = path.join(ROOT, "n8n", "workflows");
const bin = (name) => path.join(ROOT, "node_modules", ".bin", name);

const APP_PORT = 3000;
const APP_URL = `http://localhost:${APP_PORT}`;
const N8N_URL = "http://localhost:5678";
const LOAN_EVENTS_WEBHOOK = `${N8N_URL}/webhook/lendloop-loan-events`;
// C first: A and B send their failures to it.
const WORKFLOW_IDS = ["LLerrorHandler01", "LLloanEvents0001", "LLoverdueRemind1"];
// Kept in the n8n volume, so `docker compose down -v` resets it with the data.
const WORKFLOW_HASH_FILE = "/home/node/.n8n/lendloop-workflows.sha256";

const USAGE = `Usage: pnpm dev:all [--no-n8n] [--no-seed] [--reimport-workflows]

  --no-n8n              Skip Docker and n8n. Loans work; notifications are
                        queued, retried, then shown as failed in Admin.
  --no-seed             Don't load the demo neighbors, tools and loans.
  --reimport-workflows  Import and publish the n8n workflows even if
                        n8n/workflows hasn't changed.`;

const CLERK_HELP = `Add Clerk development keys to .env.local first (free, about two minutes):
  1. Create an application at https://dashboard.clerk.com (email sign-in is enough).
  2. On its API keys page, copy the publishable key and the secret key.
  3. Paste them into .env.local as NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY.
Then run pnpm dev:all again. It configures everything else.`;

// ---------------------------------------------------------------- output

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const step = (message) => console.log(`${paint("32", "›")} ${message}`);
const warn = (message) => console.log(`${paint("33", "!")} ${message}`);

/** An expected problem with a message for the user (no stack trace). */
class SetupError extends Error {}
const fail = (message) => {
  throw new SetupError(message);
};

// ---------------------------------------------------------------- env files

function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!match) continue;
    const raw = match[2].trim();
    const quoted = /^(["'])(.*)\1$/.exec(raw);
    values[match[1]] = quoted ? quoted[2] : raw.replace(/\s+#.*$/, "");
  }
  return values;
}

const readEnv = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

/** Sets KEY=value lines in place, keeping comments and order; appends new keys. */
function writeEnvValues(file, updates) {
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  for (const [key, value] of Object.entries(updates)) {
    const line = new RegExp(`^[ \\t]*${key}[ \\t]*=.*$`, "m");
    if (line.test(text)) text = text.replace(line, () => `${key}=${value}`);
    else text += `${text === "" || text.endsWith("\n") ? "" : "\n"}${key}=${value}\n`;
  }
  writeFileSync(file, text, { mode: 0o600 });
}

const isPlaceholder = (value) => !value || /replace|your-|placeholder/i.test(value);

function copyTemplate(template, target) {
  if (existsSync(target)) return;
  copyFileSync(template, target);
  chmodSync(target, 0o600); // will hold secrets
  step(`Created ${path.relative(ROOT, target)} from ${path.relative(ROOT, template)}.`);
}

// ---------------------------------------------------------------- processes

/** Runs a command to completion. Rejects only if it can't be started. */
function run(command, args, { input, inherit = false } = {}) {
  return new Promise((resolve, reject) => {
    const output = inherit ? "inherit" : "pipe";
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: [input === undefined ? "ignore" : "pipe", output, output],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => (stdout += chunk));
    child.stderr?.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
  });
}

/** Like run, but a non-zero exit is a SetupError. Args never contain secrets. */
async function mustRun(command, args, options) {
  const result = await run(command, args, options);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    fail(`\`${path.basename(command)} ${args.join(" ")}\` failed${detail ? `:\n${detail}` : "."}`);
  }
  return result;
}

const convex = (args, options) => run(bin("convex"), args, options);
const compose = (args, options) => mustRun("docker", ["compose", ...args], options);

const services = new Set();
let stopping = false;
let stopN8nOnExit = false;

/** Starts a long-running process and prefixes its output. */
function startService(label, colorCode, command, args, { critical = true, filter } = {}) {
  const tag = paint(colorCode, `[${label}]`.padEnd(9));
  const child = spawn(command, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => {
      if (!filter || filter(line)) console.log(`${tag}${line}`);
    });
  }
  services.add(child);
  const stoppedEarly = (reason) => {
    services.delete(child);
    if (stopping || !critical) return;
    console.error(`\n${tag}stopped unexpectedly (${reason}).`);
    void shutdown(1);
  };
  child.on("error", (error) => stoppedEarly(error.message));
  child.on("exit", (code, signal) => stoppedEarly(signal ?? `exit code ${code}`));
  return child;
}

async function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  if (services.size > 0 || stopN8nOnExit) console.log("\nStopping…");
  for (const child of services) child.kill("SIGINT");
  const deadline = Date.now() + 10_000;
  while (services.size > 0 && Date.now() < deadline) await sleep(100);
  for (const child of services) child.kill("SIGKILL");
  if (stopN8nOnExit) await run("docker", ["compose", "stop", "n8n"], { inherit: true });
  process.exit(exitCode);
}

async function waitFor(what, check, { timeoutMs, intervalMs = 1000, slowHint } = {}) {
  const started = Date.now();
  let hinted = false;
  for (;;) {
    if (await check().catch(() => false)) return;
    const elapsed = Date.now() - started;
    if (elapsed > timeoutMs) fail(`Timed out waiting for ${what}. See the output above.`);
    if (slowHint && !hinted && elapsed > 20_000) {
      hinted = true;
      step(slowHint);
    }
    await sleep(intervalMs);
  }
}

const responds = async (url, { okOnly = false } = {}) => {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  return okOnly ? response.ok : true;
};

const portInUse = (port) =>
  new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

// ---------------------------------------------------------------- steps

async function checkPrerequisites(options) {
  if (process.platform === "win32") fail("On Windows, run LendLoop inside WSL 2.");
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 24) warn(`Node ${process.versions.node}: LendLoop is developed on Node 24 and newer.`);

  if (!existsSync(bin("convex")) || !existsSync(bin("next"))) {
    step("Installing dependencies…");
    await mustRun("pnpm", ["install", "--frozen-lockfile"], { inherit: true });
  }

  if (options.n8n) {
    const docker = await run("docker", ["info", "--format", "{{.ServerVersion}}"]).catch(() => null);
    if (docker === null) fail("Docker isn't installed. Install Docker, or run `pnpm dev:all --no-n8n`.");
    if (docker.status !== 0) {
      fail("Docker isn't running. Start Docker Desktop (or the Docker service), or run `pnpm dev:all --no-n8n`.");
    }
  }

  if (await portInUse(APP_PORT)) {
    fail(`Port ${APP_PORT} is in use. Stop the other dev server, then run this again.`);
  }
  const convexUrl = readEnv(APP_ENV).NEXT_PUBLIC_CONVEX_URL;
  const localPort = convexUrl && /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)/.exec(convexUrl)?.[1];
  if (localPort && (await portInUse(Number(localPort)))) {
    fail(`Port ${localPort} is in use: is another \`convex dev\` running? Stop it, then run this again.`);
  }
}

/** Clerk: keys from .env.local, issuer from the publishable key, JWT template via the Backend API. */
async function configureClerk() {
  copyTemplate(path.join(ROOT, ".env.example"), APP_ENV);
  const env = readEnv(APP_ENV);
  const publishableKey = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const secretKey = env.CLERK_SECRET_KEY;
  if (isPlaceholder(publishableKey) || isPlaceholder(secretKey)) fail(CLERK_HELP);
  if (!publishableKey.startsWith("pk_test_") || !secretKey.startsWith("sk_test_")) {
    fail("Use the keys of a Clerk development instance (pk_test_… and sk_test_…) for local runs.");
  }

  // A publishable key is "pk_test_" + base64("<Frontend API host>$").
  const decoded = Buffer.from(publishableKey.slice("pk_test_".length), "base64").toString("utf8");
  const host = decoded.endsWith("$") ? decoded.slice(0, -1) : "";
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) {
    fail("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY in .env.local isn't a valid Clerk publishable key.");
  }

  // ConvexProviderWithClerk asks Clerk for a token from the template named
  // "convex" (unless the Clerk Convex integration makes session tokens
  // carry aud=convex; creating the template is harmless then).
  const api = "https://api.clerk.com/v1/jwt_templates";
  const headers = { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };
  const listed = await fetch(api, { headers, signal: AbortSignal.timeout(15_000) }).catch(() =>
    fail("Couldn't reach Clerk (api.clerk.com). Check your internet connection."),
  );
  if (listed.status === 401 || listed.status === 403) {
    fail("Clerk rejected CLERK_SECRET_KEY in .env.local. Copy it again from the Clerk dashboard.");
  }
  if (!listed.ok) fail(`Clerk answered ${listed.status} when listing JWT templates.`);
  const body = await listed.json();
  const templates = Array.isArray(body) ? body : (body.data ?? []);
  if (!templates.some((template) => template.name === "convex")) {
    const created = await fetch(api, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        name: "convex",
        // Only what LendLoop reads: the first name, falling back to the username.
        claims: { aud: "convex", given_name: "{{user.first_name}}", nickname: "{{user.username}}" },
        lifetime: 60,
        allowed_clock_skew: 5,
      }),
    });
    if (!created.ok) {
      fail(`Clerk refused to create the "convex" JWT template (${created.status}). See README → Clerk to add it by hand.`);
    }
    step('Created the Clerk JWT template "convex".');
  }
  return { issuer: `https://${host}` };
}

/** n8n/.env: generates any missing secret. Never overwrites a real value. */
function prepareN8nSecrets() {
  copyTemplate(path.join(ROOT, "n8n", ".env.example"), N8N_ENV);
  const env = readEnv(N8N_ENV);
  const secret = () => randomBytes(48).toString("base64");
  const updates = {};
  if (isPlaceholder(env.N8N_ENCRYPTION_KEY)) updates.N8N_ENCRYPTION_KEY = secret();
  for (const key of ["LENDLOOP_CONVEX_TO_N8N_SECRET", "LENDLOOP_N8N_TO_CONVEX_SECRET"]) {
    if (isPlaceholder(env[key]) || env[key].length < 32) updates[key] = secret();
  }
  const toN8n = updates.LENDLOOP_CONVEX_TO_N8N_SECRET ?? env.LENDLOOP_CONVEX_TO_N8N_SECRET;
  const toConvex = updates.LENDLOOP_N8N_TO_CONVEX_SECRET ?? env.LENDLOOP_N8N_TO_CONVEX_SECRET;
  if (toN8n === toConvex) updates.LENDLOOP_N8N_TO_CONVEX_SECRET = secret();
  if (Object.keys(updates).length > 0) {
    writeEnvValues(N8N_ENV, updates);
    step(`Generated ${Object.keys(updates).join(", ")} in n8n/.env (git-ignored).`);
  }
  return readEnv(N8N_ENV);
}

async function waitForConvexBackend() {
  await waitFor(
    "the Convex backend",
    async () => {
      const url = readEnv(APP_ENV).NEXT_PUBLIC_CONVEX_URL;
      if (!url) return false;
      return !isLocalUrl(url) || (await responds(`${url}/version`, { okOnly: true }));
    },
    { timeoutMs: 300_000, slowHint: "Still starting. The first run downloads the Convex backend." },
  );
  const env = readEnv(APP_ENV);
  const local = isLocalUrl(env.NEXT_PUBLIC_CONVEX_URL);
  const siteUrl =
    env.NEXT_PUBLIC_CONVEX_SITE_URL ??
    (local ? "http://127.0.0.1:3211" : env.NEXT_PUBLIC_CONVEX_URL.replace(".convex.cloud", ".convex.site"));
  return { local, siteUrl };
}

const isLocalUrl = (url) => /^http:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/.test(url);

/** Sets only the deployment env vars that differ. Values travel over stdin. */
async function syncConvexEnv(wanted) {
  const listed = await convex(["env", "list", "--include-values"]);
  if (listed.status !== 0) fail(`Couldn't read the Convex environment:\n${listed.stderr.trim()}`);
  const current = parseEnv(listed.stdout);
  const changed = Object.entries(wanted).filter(([key, value]) => current[key] !== value);
  if (changed.length === 0) return false;
  const input = changed.map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
  const set = await convex(["env", "set", "--force"], { input });
  if (set.status !== 0) fail(`Couldn't set the Convex environment:\n${set.stderr.trim()}`);
  step(`Set Convex env: ${changed.map(([key]) => key).join(", ")}.`);
  return true;
}

async function waitForFunctions() {
  await waitFor(
    "the Convex functions to deploy",
    async () => (await convex(["run", "provisioning:listAdmins"])).status === 0,
    { timeoutMs: 180_000, intervalMs: 2000 },
  );
}

function workflowsHash() {
  const hash = createHash("sha256");
  for (const file of readdirSync(WORKFLOWS_DIR).filter((name) => name.endsWith(".json")).sort()) {
    hash.update(`${file}\0`).update(readFileSync(path.join(WORKFLOWS_DIR, file))).update("\0");
  }
  return hash.digest("hex");
}

async function startN8n({ local, siteUrl }, reimport) {
  // n8n calls Convex's HTTP actions; from inside the container the host is
  // host.docker.internal.
  const convexSite = local ? siteUrl.replace(/\/\/(?:127\.0\.0\.1|localhost)/, "//host.docker.internal") : siteUrl;
  if (readEnv(N8N_ENV).LENDLOOP_CONVEX_SITE_URL !== convexSite) {
    writeEnvValues(N8N_ENV, { LENDLOOP_CONVEX_SITE_URL: convexSite });
  }

  const running = await compose(["ps", "--status", "running", "--quiet", "n8n"]);
  stopN8nOnExit = running.stdout.trim() === "";
  step(stopN8nOnExit ? "Starting n8n (Docker)…" : "n8n is running; applying any config changes…");
  // Recreates the container when n8n/.env or docker-compose.yml changed.
  await compose(["up", "--detach", "n8n"], { inherit: true });
  const ready = () => responds(`${N8N_URL}/healthz/readiness`, { okOnly: true });
  await waitFor("n8n", ready, { timeoutMs: 180_000, slowHint: "Still starting. The first run sets up n8n's database." });

  const hash = workflowsHash();
  const stored = await run("docker", ["compose", "exec", "-T", "n8n", "cat", WORKFLOW_HASH_FILE]);
  if (reimport || stored.stdout.trim() !== hash) {
    step("Importing and publishing the n8n workflows…");
    await compose(["exec", "-T", "n8n", "n8n", "import:workflow", "--separate", "--input=/workflows"]);
    for (const id of WORKFLOW_IDS) {
      await compose(["exec", "-T", "n8n", "n8n", "publish:workflow", `--id=${id}`]);
    }
    await compose(["exec", "-T", "n8n", "sh", "-c", `cat > ${WORKFLOW_HASH_FILE}`], { input: hash });
    // The running instance registers published workflows when it starts.
    await compose(["restart", "n8n"]);
    await waitFor("n8n to restart", ready, { timeoutMs: 180_000 });
  }

  // Show LendLoop's own n8n log lines (mock notifications, reminders, incidents).
  startService("n8n", "33", "docker", ["compose", "logs", "--follow", "--no-log-prefix", "--since", "1s", "n8n"], {
    critical: false,
    filter: (line) => line.includes("lendloop."),
  });
}

function printReady(options) {
  const stopHint = !options.n8n
    ? ""
    : stopN8nOnExit
      ? " (n8n stops too)"
      : " (n8n was already running and keeps running: docker compose stop)";
  console.log(
    [
      "",
      paint("1", "LendLoop is running."),
      `  App     ${APP_URL}`,
      options.n8n
        ? `  n8n     ${N8N_URL}  (workflows are active; set up an owner account to browse them)`
        : "  n8n     not started (--no-n8n): notifications are queued, retried, then shown as failed in Admin",
      "  Convex  pnpm exec convex dashboard  (data and function logs)",
      "",
      "  Sign up with an address like name+clerk_test@example.com and the code 424242.",
      "  Make yourself an admin after signing in once (your user id is in Clerk → Users):",
      `    pnpm exec convex run provisioning:setUserRole '{"clerkUserId":"user_…","role":"admin"}'`,
      "",
      `  Press Ctrl+C to stop${stopHint}.`,
      "",
    ].join("\n"),
  );
}

// ---------------------------------------------------------------- main

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const known = new Set(["--no-n8n", "--no-seed", "--reimport-workflows"]);
  const unknown = args.filter((arg) => !known.has(arg));
  if (unknown.length > 0) fail(`Unknown option ${unknown.join(", ")}.\n\n${USAGE}`);
  const options = {
    n8n: !args.includes("--no-n8n"),
    seed: !args.includes("--no-seed"),
    reimport: args.includes("--reimport-workflows"),
  };

  await checkPrerequisites(options);
  const { issuer } = await configureClerk();
  const n8nEnv = options.n8n ? prepareN8nSecrets() : null;

  step("Starting Convex (a local backend, unless .env.local names another deployment)…");
  startService("convex", "36", bin("convex"), ["dev"]);
  const backend = await waitForConvexBackend();

  const wanted = { CLERK_JWT_ISSUER_DOMAIN: issuer };
  if (n8nEnv) {
    wanted.CONVEX_TO_N8N_SIGNING_SECRET = n8nEnv.LENDLOOP_CONVEX_TO_N8N_SECRET;
    wanted.N8N_TO_CONVEX_SIGNING_SECRET = n8nEnv.LENDLOOP_N8N_TO_CONVEX_SECRET;
    // A cloud deployment can't reach localhost; it needs a public HTTPS URL
    // for n8n (README → Convex), which this script doesn't set up.
    if (backend.local) wanted.N8N_LOAN_EVENTS_WEBHOOK_URL = LOAN_EVENTS_WEBHOOK;
    else warn("Cloud Convex deployment: set N8N_LOAN_EVENTS_WEBHOOK_URL to a public HTTPS URL for n8n yourself.");
  }
  await syncConvexEnv(wanted);
  await waitForFunctions();

  if (options.seed) {
    const seeded = await convex(["run", "seed:demoData"]);
    if (seeded.status !== 0) warn(`Couldn't load the demo data:\n${seeded.stderr.trim()}`);
    else if (seeded.stdout.includes("already_seeded")) step("Demo data is already loaded.");
    else step("Loaded the demo data (neighbors Ana, Sam and Lee, their tools and loans).");
  }

  if (options.n8n) await startN8n(backend, options.reimport);

  step("Starting Next.js…");
  startService("web", "35", bin("next"), ["dev", "--port", String(APP_PORT)]);
  await waitFor("the web app", () => responds(APP_URL), { timeoutMs: 180_000 });
  printReady(options);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

main().catch(async (error) => {
  console.error(`\n${paint("31", "✗")} ${error instanceof SetupError ? error.message : (error?.stack ?? error)}`);
  await shutdown(1);
});
