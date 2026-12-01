/**
 * TLSNotary presentation verification.
 *
 * Delegates cryptographic verification to the `tlsn-verifier` sidecar binary.
 * All verified data (server_name, revealed_body, timestamp) comes from the
 * cryptographic proof — never from provider self-reports.
 *
 * When the binary is not available, verification FAILS (no fake structural fallback).
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  moduleDir,
  serverSidecarExecutor,
  type SidecarExecutor,
  writeFile,
} from "../internal/runtime/mod.ts";
import { createReplayGuard } from "./replay-guard.ts";
import type {
  TlsnAttestation,
  TlsnCondition,
  TlsnRequirement,
  TlsnVerifiedData,
} from "./tlsn-types.ts";

import { getLogger } from "../internal/runtime/logger.ts";
const log = getLogger(["anchr", "tlsn"]);

// --- Proof replay protection ---
// Remembers SHA-256 hashes of accepted presentations to reject replays,
// bounded by age and entry count so a long-running Oracle stays memory-safe.
// Retention exceeds any practical max_attestation_age_seconds: once a hash
// ages out, the freshness check rejects the replayed proof instead.
const seenPresentations = createReplayGuard();

/** Visible for testing — clear the replay detection set. */
export function _clearSeenPresentationsForTest(): void {
  seenPresentations.clear();
}

/**
 * Detect regex patterns likely to cause catastrophic backtracking (ReDoS).
 * Catches: (a+)+, ((a+))+, (a|a)+, (a{1,5})*, nested groups with quantifiers.
 */
export function isSuspiciousRegex(pattern: string): boolean {
  // Strip character classes [...] to avoid false positives on brackets inside them
  const stripped = pattern.replace(/\[(?:[^\]\\]|\\.)*\]/g, "X");
  // 1. Quantified group containing alternation: (a|b)+ (a|b)* (a|b){
  if (/\([^)]*\|[^)]*\)[+*{]/.test(stripped)) return true;
  // 2. Quantifier followed by close-paren(s) followed by quantifier: ...+)+ or ...+))+ etc.
  //    This catches (a+)+, ((a+))+, (a{1,5})+ and any nesting depth.
  if (/[+*}]\)+[+*{]/.test(stripped)) return true;
  return false;
}

export interface TlsnValidationResult {
  available: boolean;
  signatureValid: boolean;
  serverIdentityValid: boolean;
  conditionResults: Array<
    { condition: TlsnCondition; passed: boolean; actual_value?: string }
  >;
  attestationFresh: boolean;
  /** Verified data extracted from the presentation (null if verification failed). */
  verifiedData?: TlsnVerifiedData;
  checks: string[];
  failures: string[];
}

function findTlsnVerifier(
  executor: SidecarExecutor = serverSidecarExecutor,
): string | null {
  // Check project-local binary first (built from crates/tlsn-verifier)
  const localPaths = [
    join(
      moduleDir(import.meta),
      "../../../../crates/tlsn-verifier/target/release/tlsn-verifier",
    ),
    join(
      moduleDir(import.meta),
      "../../../../crates/tlsn-verifier/target/debug/tlsn-verifier",
    ),
  ];
  for (const p of localPaths) {
    if (executor.isFile(p)) {
      log.debug(`Found tlsn-verifier at ${p}`);
      return p;
    }
  }

  const onPath = executor.which("tlsn-verifier");
  if (onPath) {
    log.debug(`Found tlsn-verifier at ${onPath}`);
  }
  return onPath;
}

/**
 * Resolve the verifier binary path: an explicit override (a path string, or
 * `null` to force "unavailable") takes precedence; `undefined` falls back to
 * auto-detection.
 */
function resolveTlsnVerifier(
  verifierPath: string | null | undefined,
  executor: SidecarExecutor,
): string | null {
  return verifierPath === undefined ? findTlsnVerifier(executor) : verifierPath;
}

/** Options for {@link validateTlsn}. */
export interface ValidateTlsnOptions {
  /**
   * Override the tlsn-verifier binary path. A path string, or `null` to force
   * "unavailable". Defaults to auto-detection when omitted.
   */
  verifierPath?: string | null;
  /** Compressed SEC1 public key of the trusted TLSNotary notary, as hex. */
  notaryPublicKey?: string;
  executor?: SidecarExecutor;
}

/** Default max attestation age: 5 minutes. */
const DEFAULT_MAX_AGE_SECONDS = 300;

/** Timeout for the TLSNotary verifier subprocess (seconds). */
const VERIFIER_TIMEOUT_SECONDS = 60;

function extractHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Evaluate a single condition against the revealed body.
 */
export function evaluateCondition(
  condition: TlsnCondition,
  body: string,
): { passed: boolean; actual_value?: string } {
  switch (condition.type) {
    case "contains": {
      const passed = body.includes(condition.expression);
      return {
        passed,
        actual_value: passed ? condition.expression : undefined,
      };
    }
    case "regex": {
      // Guard against catastrophic backtracking (ReDoS)
      const pattern = condition.expression;
      if (pattern.length > 500) {
        return {
          passed: false,
          actual_value: "regex pattern too long (max 500 chars)",
        };
      }
      // Reject patterns with nested quantifiers that cause exponential backtracking.
      // Covers: (a+)+, ((a+))+, (a|a)+, (a{1,5})*, etc.
      if (isSuspiciousRegex(pattern)) {
        return {
          passed: false,
          actual_value: "regex rejected: potential ReDoS pattern detected",
        };
      }
      try {
        const re = new RegExp(pattern);
        const match = re.exec(body);
        return { passed: match !== null, actual_value: match?.[0] };
      } catch {
        return { passed: false, actual_value: "invalid regex pattern" };
      }
    }
    case "jsonpath": {
      try {
        const obj = JSON.parse(body);
        const value = resolveDotPath(obj, condition.expression);
        if (value === undefined) return { passed: false };
        const actual = String(value);
        if (condition.expected !== undefined) {
          return {
            passed: actual === condition.expected,
            actual_value: actual,
          };
        }
        return { passed: true, actual_value: actual };
      } catch {
        return { passed: false, actual_value: "invalid JSON" };
      }
    }
    default:
      return { passed: false };
  }
}

/** Blocked property names to prevent prototype chain traversal. */
const BLOCKED_PROPS = new Set(["__proto__", "constructor", "prototype"]);

function resolveDotPath(obj: unknown, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    if (BLOCKED_PROPS.has(part)) return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export async function validateTlsn(
  attestation: TlsnAttestation,
  requirement: TlsnRequirement,
  options?: ValidateTlsnOptions,
): Promise<TlsnValidationResult> {
  const checks: string[] = [];
  const failures: string[] = [];
  const maxAgeSeconds = requirement.max_attestation_age_seconds ??
    DEFAULT_MAX_AGE_SECONDS;

  // --- Proof replay protection ---
  const presentationHash = createHash("sha256").update(attestation.presentation)
    .digest("hex");
  if (seenPresentations.has(presentationHash)) {
    failures.push(
      "TLSNotary: presentation already used — proof replay rejected",
    );
    return {
      available: true,
      signatureValid: false,
      serverIdentityValid: false,
      conditionResults: [],
      attestationFresh: false,
      checks,
      failures,
    };
  }

  const executor = options?.executor ?? serverSidecarExecutor;
  const verifierPath = resolveTlsnVerifier(options?.verifierPath, executor);

  // --- Binary required ---
  if (!verifierPath) {
    failures.push(
      "TLSNotary: tlsn-verifier binary not available — cannot verify presentation",
    );
    return {
      available: false,
      signatureValid: false,
      serverIdentityValid: false,
      conditionResults: [],
      attestationFresh: false,
      checks,
      failures,
    };
  }

  const notaryPublicKey = options?.notaryPublicKey?.trim();
  if (!notaryPublicKey) {
    failures.push(
      "TLSNotary: pinned notary public key not configured — cannot verify presentation",
    );
    return {
      available: false,
      signatureValid: false,
      serverIdentityValid: false,
      conditionResults: [],
      attestationFresh: false,
      checks,
      failures,
    };
  }

  // --- Cryptographic verification ---
  const cryptoResult = await runVerifierBinary(
    verifierPath,
    attestation,
    notaryPublicKey,
    executor,
  );
  if (!cryptoResult.signatureValid) {
    failures.push(
      `TLSNotary: presentation signature invalid — ${
        cryptoResult.error ?? "verification failed"
      }`,
    );
    return {
      available: true,
      signatureValid: false,
      serverIdentityValid: false,
      conditionResults: [],
      attestationFresh: false,
      checks,
      failures,
    };
  }

  checks.push(
    "TLSNotary: presentation signature valid (cryptographically verified)",
  );

  const verifiedServerName = cryptoResult.verifiedServerName;
  const verifiedBody = cryptoResult.verifiedBody ?? "";
  const verifiedTime = cryptoResult.verifiedTime; // unix seconds

  // --- Server identity / domain matching ---
  let serverIdentityValid = false;
  const expectedHostname = requirement.domain_hint ??
    extractHostname(requirement.target_url);
  if (expectedHostname && verifiedServerName === expectedHostname) {
    checks.push(`TLSNotary: server name matches target (${expectedHostname})`);
    serverIdentityValid = true;
  } else if (expectedHostname) {
    failures.push(
      `TLSNotary: server name "${
        verifiedServerName ?? "unknown"
      }" does not match target "${expectedHostname}"`,
    );
  }

  // --- Freshness check (using verified timestamp from the proof) ---
  let attestationFresh = false;
  if (verifiedTime != null) {
    const ageMs = Date.now() - verifiedTime * 1000;
    attestationFresh = ageMs >= 0 && ageMs < maxAgeSeconds * 1000;
    if (attestationFresh) {
      checks.push(
        `TLSNotary: attestation fresh (${
          Math.round(ageMs / 1000)
        }s old, max ${maxAgeSeconds}s)`,
      );
    } else {
      failures.push(
        `TLSNotary: attestation too old (${
          Math.round(ageMs / 1000)
        }s, max ${maxAgeSeconds}s)`,
      );
    }
  } else {
    failures.push(
      "TLSNotary: no timestamp in proof — cannot verify attestation freshness",
    );
  }

  // --- Condition evaluation (using cryptographically verified body) ---
  const conditionResults: TlsnValidationResult["conditionResults"] = [];
  if (requirement.conditions) {
    for (const condition of requirement.conditions) {
      const result = evaluateCondition(condition, verifiedBody);
      conditionResults.push({ condition, ...result });
      const label = condition.description ??
        `${condition.type}:${condition.expression}`;
      if (result.passed) {
        checks.push(`TLSNotary condition passed: ${label}`);
      } else {
        failures.push(`TLSNotary condition failed: ${label}`);
      }
    }
  }

  // Mark presentation as used (prevents replay of the same proof)
  seenPresentations.add(presentationHash);

  return {
    available: true,
    signatureValid: true,
    serverIdentityValid,
    conditionResults,
    attestationFresh,
    verifiedData: {
      server_name: verifiedServerName ?? "",
      revealed_body: verifiedBody,
      revealed_headers: cryptoResult.verifiedHeaders,
      session_timestamp: verifiedTime ?? 0,
    },
    checks,
    failures,
  };
}

// --- Sidecar binary interaction ---

interface VerifierBinaryResult {
  signatureValid: boolean;
  verifiedServerName?: string;
  verifiedBody?: string;
  verifiedHeaders?: string;
  verifiedTime?: number;
  error?: string;
}

async function runVerifierBinary(
  verifierPath: string,
  attestation: TlsnAttestation,
  notaryPublicKey: string,
  executor: SidecarExecutor,
): Promise<VerifierBinaryResult> {
  const tempDir = await mkdtemp(join(tmpdir(), "anchr-tlsn-"));
  const presentationPath = join(tempDir, "presentation.tlsn");

  try {
    const presentationData = Buffer.from(attestation.presentation, "base64");
    await writeFile(presentationPath, presentationData);

    const proc = executor.spawn([verifierPath, "verify", presentationPath], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ANCHR_TLSN_NOTARY_PUBLIC_KEY_HEX: notaryPublicKey },
    });

    const timeoutMs = VERIFIER_TIMEOUT_SECONDS * 1000;
    let timer: ReturnType<typeof setTimeout>;
    const timedOut = await Promise.race([
      proc.exited.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
      }),
    ]);
    clearTimeout(timer!);

    if (timedOut) {
      proc.kill();
      return {
        signatureValid: false,
        error: `verifier timed out after ${VERIFIER_TIMEOUT_SECONDS}s`,
      };
    }

    const stdout = await new Response(proc.stdout).text();
    if (proc.exitCode !== 0) {
      const stderr = await new Response(proc.stderr).text();
      let error = stderr.trim() || `verifier exited with code ${proc.exitCode}`;
      try {
        const failure: unknown = JSON.parse(stdout);
        if (
          failure && typeof failure === "object" && "error" in failure &&
          typeof failure.error === "string" && failure.error.trim()
        ) {
          error = failure.error.trim();
        }
      } catch {
        // A process failure can occur before the verifier emits JSON.
      }
      return { signatureValid: false, error: error.slice(0, 200) };
    }

    try {
      const result = JSON.parse(stdout) as {
        valid?: boolean;
        server_name?: string;
        revealed_body?: string;
        revealed_headers?: string;
        time?: number;
        error?: string;
      };
      return {
        signatureValid: result.valid === true,
        verifiedServerName: result.server_name ?? undefined,
        verifiedBody: result.revealed_body ?? undefined,
        verifiedHeaders: result.revealed_headers ?? undefined,
        verifiedTime: result.time ?? undefined,
      };
    } catch {
      return {
        signatureValid: false,
        error: "failed to parse verifier output",
      };
    }
  } catch (err) {
    return { signatureValid: false, error: String(err) };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
