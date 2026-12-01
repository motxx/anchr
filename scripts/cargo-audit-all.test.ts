import { expect } from "@std/expect";
import { join } from "node:path";

Deno.test("cargo audit limits the stable Rust exception to dalek 4.1.3", async () => {
  const bin = await Deno.makeTempDir();
  try {
    async function executable(name: string, body: string) {
      await Deno.writeTextFile(join(bin, name), "#!/bin/sh\n" + body, {
        mode: 0o755,
      });
    }
    await executable("cargo-audit", "exit 0");
    await executable("rustc", 'echo "release: $TEST_RELEASE"');
    await executable(
      "cargo",
      `[ "$(basename "$PWD")" = tlsn-prover ] || exit 0
case " $* " in
  *" --json "*) echo "$TEST_REPORT"; exit 1 ;;
  *" --ignore RUSTSEC-2026-0620 "*) exit "$TEST_OTHER_FAILURE" ;;
  *) exit 1 ;;
esac`,
    );
    const advisory = "RUSTSEC-2026-0620";
    const cases = [
      { release: "1.94.0", versions: ["4.1.3"], code: 0 },
      { release: "1.94.0-nightly", versions: ["4.1.3"], code: 1 },
      { release: "1.94.0", versions: ["4.1.3", "5.0.0"], code: 1 },
      { release: "1.94.0", versions: ["4.1.3"], otherFailure: 1, code: 1 },
      { release: "1.94.0", versions: ["4.1.3"], bootstrap: "1", code: 1 },
    ];
    for (const c of cases) {
      const list = c.versions.map((version) => ({
        advisory: { id: advisory },
        package: { name: "curve25519-dalek", version },
      }));
      const result = await new Deno.Command("bash", {
        args: ["scripts/cargo-audit-all.sh"],
        env: {
          PATH: bin + ":" + Deno.env.get("PATH"),
          RUSTC: join(bin, "rustc"),
          RUSTC_BOOTSTRAP: c.bootstrap ?? "",
          TEST_RELEASE: c.release,
          TEST_REPORT: JSON.stringify({ vulnerabilities: { list } }),
          TEST_OTHER_FAILURE: String(c.otherFailure ?? 0),
        },
      }).output();
      expect(result.code, JSON.stringify(c)).toBe(c.code);
    }
  } finally {
    await Deno.remove(bin, { recursive: true });
  }
});
