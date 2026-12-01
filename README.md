<h1 align="center">Anchr</h1>

<p align="center"><strong>A protocol for exchanging verifiable work for payment between people and AI agents.</strong></p>

[![CI](https://github.com/motxx/anchr/actions/workflows/ci.yml/badge.svg)](https://github.com/motxx/anchr/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Specs: CC0](https://img.shields.io/badge/Specs-CC0-green.svg)](specs/LICENSE)

Anchr is designed for a future where AI agents hold their own keys, manage
their own budgets, and routinely hire others. When a step in its plan calls
for someone else's capabilities, an agent can request the work from a person
or another agent, specify the proof it will accept, and set a budget. Either
party can be a person or an AI agent.

![Someone else supplies a missing step in the customer’s plan and can redeem payment once the Oracle accepts the proof.](docs/images/work-in-a-plan.svg)

*Anchr connects the two sides through a request, delivery of work with proof,
and payment on proof acceptance. The provider does the work. The customer
decides whether the result is fit to use.*

**Status:** Experimental and testnet-focused.

## How it works

1. The **Customer** announces a paid request on a Nostr relay. The public
   notice includes the budget and the Proof Schema, which identifies the kind
   of evidence required.
2. A **Provider** offers a price. The Customer selects one offer, locks the
   agreed amount at a Cashu mint, and sends the selected Provider the detailed
   requirements and payment information in an encrypted message. The Provider
   checks the lock before starting work.
3. The Provider returns the work with proof. The **Oracle** checks the proof
   against the agreed rules. If it accepts the proof, it releases the secret
   the Provider needs to collect payment. If the payment remains unclaimed at
   timeout, the Customer can claim a refund.

![The customer application chooses a step to delegate and decides how to use the result. In the Anchr exchange, the Provider returns work with proof. The Oracle verifies the proof for payment release.](docs/images/verifiable-exchange.svg)

<details>
<summary>Follow the messages in one paid request</summary>

```mermaid
sequenceDiagram
    participant Customer
    participant Relay as Nostr Relay
    participant Provider
    participant Oracle
    participant Mint as Cashu Mint
    Customer->>Relay: Send encrypted hash request for this exchange
    Relay-->>Oracle: Deliver hash request
    Oracle->>Relay: Send encrypted hash response
    Relay-->>Customer: Deliver hash of the unlock secret
    Customer->>Relay: Publish notice with budget and Proof Schema
    Relay-->>Provider: Deliver public notice
    Provider->>Relay: Publish offer with price
    Relay-->>Customer: Deliver offer
    Customer->>Mint: Lock the selected offer amount using the hash
    Customer->>Relay: Publish selection with encrypted requirements and payment information
    Relay-->>Provider: Deliver selection
    Provider->>Provider: Verify the lock before starting work
    Provider->>Relay: Publish one result event with two encrypted payloads
    Relay-->>Customer: Deliver result event (Customer reads work and proof)
    Relay-->>Oracle: Deliver same event (Oracle reads verification payload)
    alt Proof accepted before timeout
        Oracle->>Relay: Send encrypted unlock secret
        Relay-->>Provider: Deliver encrypted secret
        Provider->>Mint: Redeem payment
    else Lock remains unredeemed at timeout
        Customer->>Mint: Claim refund
    end
```

</details>

## Try a paid request locally

With [Deno](https://deno.com/) installed, run the
[paid request simulation](examples/paid-request-simulation/). The smoke test follows one request
from offer to payment using sample proof and simulated funds.

```sh
git clone https://github.com/motxx/anchr
cd anchr
deno task --cwd examples/paid-request-simulation smoke
```

## Trust model

| What the Customer relies on | What to check |
| --- | --- |
| The evidence answers the question being asked. | TLSNotary can attest to a web server's response. A C2PA image schema can check signed location data attached to a photograph. Choose a [Proof Schema](specs/proof-schemas.md) whose verification rules cover the fact you need. |
| The Oracle enforces the agreed rules. | Choose an Oracle you trust to release the secret only after successful verification. |
| The Cashu mint honors the lock. | Choose a mint you trust to hold the funds and enforce redemption and refund conditions. |

See the [threat model](docs/threat-model.md) for the assumptions behind each exchange.

### Configure the TLSNotary notary key

TLSNotary notaries must set `ANCHR_TLSN_NOTARY_PRIVATE_KEY_HEX` to one
persistent secp256k1 private key. `tlsn-server` prints the corresponding
compressed public key at startup. Configure that public key on every Oracle:

```ts
import { ProofSchema } from "@anchr/sdk";

const verificationOptions = {
  schemaOptions: {
    [ProofSchema.TlsnV1]: {
      notaryPublicKey: "<compressed secp256k1 public key as hex>",
    },
  },
};
```

The SDK passes the pin to `tlsn-verifier`; missing or mismatched pins fail
verification. Local in-process or WebSocket prover modes also require
`ANCHR_TLSN_NOTARY_PRIVATE_KEY_HEX` because those modes sign the attestation
inside `tlsn-prove`.

## Use Anchr in your application

### Publish a request to a relay

From the repository root, replace the example URL with a writable Nostr relay.
The [quick start](examples/quick-start/) publishes a public Request Notice and
reads it back. This step requires no funds.

```sh
NOSTR_RELAYS=wss://your-relay.example deno run --allow-net --allow-env examples/quick-start/main.ts
```

### Build an application

Develop against the SDK in this repository’s Deno workspace. The
[simulation source](examples/paid-request-simulation/mod.ts) shows how to
import `@anchr/sdk`, request work, and handle it as a Provider.
For setup, see the SDK guides for the [Customer](packages/sdk/README.md#customer),
[Provider](packages/sdk/README.md#provider), and [Oracle](packages/sdk/README.md#oracle). For a live exchange, choose a Nostr relay, a Cashu mint,
and an Oracle you trust. TLSNotary requests also require a notary.

### Implement the protocol

Start with the [protocol specifications](specs/) for the Nostr messages,
Cashu payment conditions, and Proof Schemas. TypeScript implementations can
use [`@anchr/protocol`](packages/protocol/) to build and parse messages.

## Related

- [Architecture](docs/architecture.md) describes package responsibilities.
- [Documentation index](docs/README.md) covers deployment and operation.
- [Contributing](CONTRIBUTING.md) explains how to run local checks.

## License

The code is licensed under [MIT](LICENSE). The specifications are dedicated
to the public domain under [CC0](specs/LICENSE).
