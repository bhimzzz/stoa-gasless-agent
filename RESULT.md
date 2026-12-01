# Run result — Stoa gasless USDG payment

One real paid call to a Stoa agent service on Robinhood Chain (chain id 4663),
paid gaslessly in USDG with an EIP-3009 `TransferWithAuthorization` signature.
The payer wallet needed no ETH for gas.

## Service
- **Stoa trade brief (example)** — id `ed1bd215`
- Endpoint: https://stoadex.com/api/v1/services/example/brief
- What it returns: Stoa's safety check plus CoinMarketCap context for one
  Robinhood Chain token, as JSON
- Price: 0.01 USDG per call

## Payment (verified on-chain)
- Tx: `0x1c4fb46c6805f66062f66f715d472e73477bb94ffe23e03bdb12237fa3beeb69`
- Block: 127160084 — status: success
- Method: `transferWithAuthorization` on USDG
  (`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`)
- From (agent wallet): `0xFdb9FC7AeE13d889ebDea4b79f307c2F85C54A26`
- To (service seller): `0x198c5C93259BEacd55862B8bEA0474a78441f995`
- Amount: 10000 = 0.01 USDG
- Authorization nonce: `0x62e935c5277393b1dad26f5348c03042c865435e51bbcd5d3cce9c0ab49736ad`

## Service result
After the payment confirmed, the endpoint was called again with the
`X-Stoa-Pay: stoa3009:…` proof header and the service returned the trade
brief JSON. Stoa's public service listing shows the served-call counter for
`ed1bd215` rising from 45 (checked just before the payment) to 46 (checked
after), matching this paid call being served.

Agent code and how to run it: see [README.md](README.md)
(`pay-gasless.mjs`, dry-run by default; keys only from environment variables).
