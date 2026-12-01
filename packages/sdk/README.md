# @anchr/sdk

Customer, Provider, and Oracle orchestration for verifiable paid requests: Nostr
transport over Cashu HTLC settlement with proof verification.

The actor SDK APIs below are the primary integration path. Anchr has no default
hosted server, mandatory REST API, or root hosted-server client. App-owned HTTP
gateways should use explicit adapters outside the root SDK contract.

## Trust Assumptions

The SDK enforces the honest-wrapper invariant from
`../../docs/threat-model.md#inv-02-oracle-wrapper-does-not-release-preimage-when-verification-fails`:
the bundled Oracle/query-service path does not release the Cashu HTLC preimage
when verification fails. That invariant does not make a solo Oracle Byzantine
fault tolerant; a malicious Oracle, or a colluding FROST threshold, can still
sign an incorrect outcome outside the wrapper.

The default payment adapters also inherit the current Cashu Mint trust model:
the deployment trusts its chosen Mint for solvency and HTLC enforcement. Use
explicit Oracle whitelists, threshold signing where appropriate, and deployment
owned Mint policy before treating a flow as production infrastructure.

## Run from the workspace

From the repository root, run the example against the local SDK:

```sh
deno task --cwd examples/paid-request-simulation smoke
```

The [example source](../../examples/paid-request-simulation/mod.ts) imports
`@anchr/sdk` through the Deno workspace.

## Customer

```ts
import {
  type CashuProof,
  createCashuClient,
  createCustomer,
  createRelayClient,
  ProofSchema,
} from "@anchr/sdk";

const mintUrl = "https://mint.test.example";
const relayUrls = ["wss://relay.test.example"];
const oraclePubkey = "npub1exampleoraclepubkey";
const cashuProofsFromYourWallet: CashuProof[] = [];

const customer = createCustomer({
  // The Oracle hash bootstrap rides the relay as NIP-44 DMs.
  oracles: [{ pubkey: oraclePubkey }],
  relays: relayUrls,
  mint: mintUrl,
  cashuClient: createCashuClient({ mintUrl }),
  relayClient: createRelayClient(relayUrls),
});

const result = await customer.request({
  spec: {
    schema: ProofSchema.TlsnV1,
    predicate: { target: "https://api.github.com/users/alice" },
  },
  payment: { maxAmount: 1000 },
  fundingProofs: cashuProofsFromYourWallet,
});

console.log(result.data, result.proof, result.providerPubkey);

// Close the relay pool when done (mirrors Provider.stop()).
await customer.close();
```

`customer.request()` returns when the selected Provider’s result arrives. It proceeds
independently of the Oracle’s payment decision. To check the proof before using
`result.data`, configure a matching `verifierAdapters` entry. If that verifier
rejects the proof, the request throws. With no matching verifier, the SDK
returns the data and proof for the application to evaluate.

For a multi-oracle whitelist, keep `oracles` as the trust policy; entries use
the relay-DM bootstrap:

```ts
import {
  createCashuClient,
  createCustomer,
  createRelayClient,
} from "@anchr/sdk";

const mintUrl = "https://mint.test.example";
const relayUrls = ["wss://relay.test.example"];
const oracleA = "npub1exampleoraclea";
const oracleB = "npub1exampleoracleb";

const multiOracleCustomer = createCustomer({
  oracles: [
    { pubkey: oracleA },
    { pubkey: oracleB },
  ],
  relays: relayUrls,
  mint: mintUrl,
  oracleSelector: (oracles: readonly string[]) => oracles[1] ?? oracles[0],
  cashuClient: createCashuClient({ mintUrl }),
  relayClient: createRelayClient(relayUrls),
});
```

## Provider

```ts
import {
  createCashuClient,
  createProvider,
  createRelayClient,
} from "@anchr/sdk";

const mintUrl = "https://mint.test.example";
const relayUrls = ["wss://relay.test.example"];
const oraclePubkey = "npub1exampleoraclepubkey";

const provider = createProvider({
  oracles: [oraclePubkey],
  relays: relayUrls,
  mint: mintUrl,
  privKey: "provider-secret-key-placeholder",
  cashuClient: createCashuClient({ mintUrl }),
  relayClient: createRelayClient(relayUrls),
});

await provider.serve(async (request) => {
  // Decide whether to offer and at what price; return null to decline.
  return {
    amountSats: 100,
    produce: async () => ({
      data: {/* payload defined by the Proof Schema */},
      proof: "proof-placeholder",
    }),
  };
});
```

Provider implementations must verify the selected Payment Lock before
irreversible work and keep redeem decisions narrower than clean-settlement or
audit decisions. The normative rules live in `specs/paid-request-exchange.md`
and `docs/threat-model.md`.

## Oracle

Use `createOracleNostrService` from `@anchr/sdk/adapters/nostr` with the
Oracle’s persistent identity and a relay client. In the hosting application,
use `generateRequestHash` to obtain the payment hash, pass the agreed
requirements to `watchRequest`, and call `recordSelectedProvider` when the
Customer selects an offer. The service verifies the submitted proof before
sending the unlock secret. See the [service configuration](src/adapters/nostr/oracle-service.ts)
and the [relay integration example](src/adapters/nostr/oracle-service.integration.test.ts).

## Proofs

Each request carries a `schema` URL; the provider's handler interprets it. URLs
the SDK ships as constants:

| URL                                               | Meaning                                     |
| ------------------------------------------------- | ------------------------------------------- |
| `https://anchr-spec.org/spec/proof/tlsn/v1`       | TLSNotary attestation of an HTTPS response  |
| `https://anchr-spec.org/spec/proof/c2pa-image/v1` | C2PA image manifest with signed GPS binding |

Provide your own `produce(): Promise<{ data, proof }>` in the Provider handler.
TLSNotary and C2PA verifier helpers are exported from `@anchr/sdk/proofs`.
Applications can publish their own HTTPS schema URLs for proof formats that are
outside the v0 built-in schema set.

## Testing

The default `cashuClient` and `relayClient` open live connections. For unit
tests, inject the in-memory fakes from `@anchr/sdk/testing`:

```ts
import { createCustomer } from "@anchr/sdk";
import {
  createInMemoryCashuClient,
  createInMemoryRelayClient,
} from "@anchr/sdk/testing";

const relayUrls = ["wss://relay.test.example"];
const oraclePubkey = "npub1exampleoraclepubkey";

const cashuClient = createInMemoryCashuClient();

const customer = createCustomer({
  oracles: [{ pubkey: oraclePubkey }],
  relays: relayUrls,
  mint: cashuClient.mintUrl,
  cashuClient,
  relayClient: createInMemoryRelayClient(),
});

// After driving a flow, assert on the recorded calls:
// cashuClient.binds / cashuClient.redeems
```

Real e2e coverage against a regtest Cashu mint and Nostr relay lives at
`e2e/regtest/sdk-integration.test.ts` in this repo.

## License

MIT
