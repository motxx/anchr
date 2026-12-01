---
name: check-silent-bypass
description: Review changed package TypeScript for branches that skip verification, swallow failures, or report success without performing a required operation. Use for verification, validation, settlement, redemption, authentication, authorization, escrow, payment, signing, or quorum changes.
argument-hint: "[<file-or-glob>...]"
---

## Review scope

Review `packages/*/src/**/*.ts(x)`. Exclude tests, declarations, SDK testing
helpers, build output, and dependencies. Use the requested paths if supplied,
otherwise use files edited in this session. Fall back to the branch diff
(`origin/main...HEAD`), then to uncommitted changes (`git diff --name-only HEAD`).
If no files qualify, report that and stop.

## What to look for

Read each selected file in full. For each success path, identify what the
caller relies on and where the code establishes it.

- **Skipped check.** A branch accepts input without the verification applied
  on another branch. Follow alternate handlers to see whether they enforce
  the same requirement.
- **Failure reported as success.** A required operation throws or returns
  a failure, but the caller receives a success result. Distinguish required
  work from documented best-effort operations.
- **Work claimed but never performed.** A function reports settlement,
  persistence, or another effect without performing or delegating it. An
  early success is valid when the code establishes the work already happened.

Respect documented exceptions marked `// allow-bypass: <reason>`. Report
confirmed bypasses as HIGH with the path, line, consequence, and smallest fix.
For a plausible bypass with unclear impact, report MEDIUM and ask whether the
behavior is intentional. If there are no findings, report the scope reviewed.

## Recording a branch review

The [verification script](../../scripts/silent-bypass-verify.ts) records the
committed branch diff against `BYPASS_BASE` (default `origin/main`). Only
record after reviewing the committed version of every file selected by the
script, addressing HIGH findings, and obtaining acceptance for any remaining
MEDIUM findings. A partial or working-tree-only review ends with the report.

```bash
deno run --allow-read --allow-run --allow-write --allow-env \
  scripts/silent-bypass-verify.ts --record
```
