# stoa-gasless-agent

An agent that pays a [Stoa](https://stoadex.com) agent service on
**Robinhood Chain** (chain ID 4663) **gaslessly** — the payer never sends a
transaction and needs no ETH at all. It only *signs* an EIP-3009
`transferWithAuthorization` for USDG (the x402 "exact" scheme). Anyone — a
runner, a relayer, a friend — can then submit that signed authorization
on-chain, and the agent calls the paid service with the payment proof
attached.

Built for the Stoa × Nomad builder bounty: *pay a Stoa agent service
gaslessly — read the 402 terms, sign a USDG authorization (EIP-3009), call
again with proof of payment, get the result. No ETH needed.*

## How it works

Following the [Stoa agent-services docs](https://stoadex.com/docs/agent-services):

1. **Discover** — `GET https://stoadex.com/api/v1/services` lists every
   service with its price per call in USDG.
2. **Read the 402 terms** — `GET /api/v1/services/<id>/call` returns a fresh
   x402 block: `payTo`, `maxAmountRequired`, the USDG contract as `asset`,
   a one-time `nonce`, and the exact EIP-712 domain + message to sign.
3. **Sign** — the payer wallet signs `TransferWithAuthorization`
   (`from`, `to`, `value`, `validAfter`, `validBefore`, `nonce`) against the
   USDG domain (`Global Dollar`, version `1`, chain 4663). The signature
   authorizes *exactly* the service price to *exactly* the seller, for at
   most one hour.
4. **Submit** — a relayer (any wallet with a little ETH for gas) calls
   `USDG.transferWithAuthorization(from, to, value, validAfter, validBefore,
   nonce, v, r, s)` on Robinhood Chain. Stoa never submits or holds funds.
5. **Call with proof** — the agent calls the service endpoint with the
   header `X-Stoa-Pay: stoa3009:<service id>:<payment id>:<block>:<payer>`.
   The seller verifies the payment with Stoa (`consume=1`, so one payment
   buys exactly one call) and returns the result.

## Run it

```bash
npm install

# Dry run (default): fetch live terms, print the exact typed data that
# would be signed. Nothing is signed or submitted.
PAYER_PRIVATE_KEY=0x... node pay-gasless.mjs

# Real run: sign, submit the authorization, call the service.
SEND=1 PAYER_PRIVATE_KEY=0x... node pay-gasless.mjs

# Optional: a separate relayer pays the submission gas.
SEND=1 PAYER_PRIVATE_KEY=0x... RELAYER_PRIVATE_KEY=0x... node pay-gasless.mjs
```

Environment variables:

| Variable | Meaning |
| --- | --- |
| `PAYER_PRIVATE_KEY` | Wallet holding ≥ the service price in USDG on Robinhood Chain. Signs only; needs no ETH. |
| `RELAYER_PRIVATE_KEY` | Optional. Submits the authorization and pays gas. Defaults to the payer key. |
| `SEND` | Set to `1` to actually sign + submit + call. Anything else = dry run. |
| `SERVICE_ID` | Which listed service to buy. Defaults to the first listed (currently Stoa's own example trade brief, 0.01 USDG). |
| `BRIEF_TOKEN` | Token address the example brief reports on. Defaults to USDG itself. |
| `RPC_URL` | Robinhood Chain RPC. Defaults to the public endpoint. |
| `STOA_API` | Stoa API base. Defaults to `https://stoadex.com/api/v1`. |

## Safety

- **Dry-run by default.** Review the printed domain + message before ever
  setting `SEND=1`.
- Keys are read from environment variables only — never written to disk,
  never printed, and `.env` / `*.key` are git-ignored. **Never commit a
  private key to this (or any) repository.**
- The authorization is single-use (unique nonce), amount-capped (exactly
  the service price), recipient-locked (the seller wallet from the `/call`
  response), and short-lived (≤ 1 hour).
- Payments on-chain cannot be reversed — that is the point of the scheme,
  and why the amounts above are worth double-checking.

## What a successful run prints

The service terms, the payer's USDG balance, the signed authorization, the
submission transaction hash, the confirmation block, and the service's
response — for the example service, a one-call trade brief (Stoa safety
check + CoinMarketCap market context for the token) as JSON.

## License

MIT
