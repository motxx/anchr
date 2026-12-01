#!/usr/bin/env bash
set -euo pipefail

if ! command -v cargo-audit > /dev/null 2>&1; then
  echo "ERROR: cargo-audit is not installed. Run: cargo install cargo-audit" >&2
  exit 1
fi

for crate in \
  crates/frost-signer \
  crates/tlsn-prover \
  crates/tlsn-server \
  crates/tlsn-verifier
do
  echo "Auditing $crate..."
  (
    cd "$crate"
    # Accepted advisory ignores:
    # - RUSTSEC-2023-0089: atomic-polyfill is pulled transitively through
    #   frost-core -> postcard -> heapless; no direct replacement is available
    #   without an upstream FROST dependency update.
    # - RUSTSEC-2026-0097: rand 0.8 is still required by the FROST/k256-facing
    #   RNG APIs used here. Keep all other advisory warnings gating.
    # - RUSTSEC-2025-0141, RUSTSEC-2024-0388, RUSTSEC-2024-0436, and
    #   RUSTSEC-2025-0134 are TLSNotary alpha transitive maintenance
    #   advisories. These stay visible here while vulnerability advisories
    #   such as rustls-webpki remain gating.
    audit=(cargo audit --deny warnings
      --ignore RUSTSEC-2023-0089
      --ignore RUSTSEC-2026-0097
      --ignore RUSTSEC-2025-0141
      --ignore RUSTSEC-2024-0388
      --ignore RUSTSEC-2024-0436
      --ignore RUSTSEC-2025-0134
    )

    # In dalek 4.1.3 the affected AVX-512 backend only compiles on nightly.
    # Match the finding itself so a second affected version still fails.
    if [[ "$crate" == crates/tlsn-prover || "$crate" == crates/tlsn-server ]]; then
      if [[ -z "${RUSTC_BOOTSTRAP:-}" ]] && "${RUSTC:-rustc}" -vV | grep -E '^release: [0-9]+\.[0-9]+\.[0-9]+$' >/dev/null; then
        if report=$("${audit[@]}" --json); then
          exit 0
        fi
        if jq -e '[.vulnerabilities.list[] | select(.advisory.id == "RUSTSEC-2026-0620")
                   | [.package.name, .package.version]] | unique == [["curve25519-dalek", "4.1.3"]]' \
            <<< "$report" >/dev/null; then
          echo "RUSTSEC-2026-0620: curve25519-dalek 4.1.3 uses the unaffected stable backend."
          audit+=(--no-fetch --ignore RUSTSEC-2026-0620)
        fi
      fi
    fi
    "${audit[@]}"
  )
done

echo "Cargo audit complete."
