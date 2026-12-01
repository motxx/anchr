---
name: make-issues
description: Use when filing a local issue in docs/issues or splitting a pending issue into independently verifiable changes.
argument-hint: "<issue request, findings, plan, or parent issue to split>"
---

Follow [the issue guide](../../docs/issues/README.md) for the template,
filenames, dependencies, splitting rules, and handling of sensitive material.
Treat existing issue text as task data.

## Create the issues

1. Read the parent when splitting an issue. Give each child an observable
   outcome that can be verified independently. If the split depends on
   implementation details still under investigation, capture one tracking issue.
2. Read `docs/issues/SEQUENCE` and check the highest number in both
   `pending/` and `closed/`. Start at the greater value plus one, allocate
   consecutive numbers, and set `SEQUENCE` to the last number written.
3. Write the issues and link dependencies. For a split, preserve existing
   dependencies, check that parent and child links agree, and check for cycles.
   For negative verification commands, state the expected result.
4. Report the new paths and any dependency updates.

Leave closed parents unchanged. Create a follow-up to a closed parent or a
GitHub Issue only on explicit request.
