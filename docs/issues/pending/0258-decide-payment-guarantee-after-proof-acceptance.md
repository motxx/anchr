# Decide what payment guarantee follows Oracle acceptance

Created: 2026-12-02
Model: GPT-6

## Priority

design

## Dependencies

Depends on:
- None

Blocks:
- None

## Summary

Decide what a Provider can rely on when the Oracle accepts its Proof before
the Payment Lock's refund time. The Customer may already have the Work.
Release Material can arrive too late for the Provider to redeem before a
Customer refund succeeds. In that case the Provider has fulfilled the request
and remains unpaid.

## Rationale

The [exchange specification](../../../specs/paid-request-exchange.md#release-and-redeem)
separates Oracle release from redemption at the mint. The
[delivery specification](../../../specs/messaging.md#nip-44-delivery)
allows retries. Neither event alone establishes that the mint paid the
Provider. Issues 0254 and 0255 cover SDK recovery for refund and redemption;
this issue owns the protocol guarantee on which both parties can rely.

## Acceptance

- The specification states what timely acceptance guarantees to the Provider,
  under which delivery, availability, and timing assumptions, and when the
  Customer remains entitled to claim a refund.
- The decision explains who bears the loss if the Customer receives the Work
  and release delivery or redemption is delayed. The README's payment
  description and sequence diagram agree with the decision.

## Verification

- Trace timely acceptance followed by successful redemption, timely acceptance
  followed by delayed delivery and a successful refund, and expiry without
  acceptance. For each, identify the permitted settlement outcomes and what
  the parties can observe. Distinguish refund eligibility from a completed
  refund.

## Plan

- Compare retaining the current conditional redemption guarantee with offering
  stronger protection for accepted Work. Assess the effect on Customer fund
  recovery, Provider risk, and the changes required of compatible implementations.
