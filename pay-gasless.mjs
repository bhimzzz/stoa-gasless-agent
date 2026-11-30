#!/usr/bin/env node
/**
 * stoa-gasless-agent
 *
 * An agent that pays a Stoa agent service on Robinhood Chain *gaslessly*:
 * the payer never sends a transaction and needs no ETH. It only signs an
 * EIP-3009 `transferWithAuthorization` for USDG (x402 "exact" scheme);
 * any relayer can then submit that authorization on-chain, and the agent
 * calls the service with the payment proof in the `X-Stoa-Pay` header.
 *
 * Flow (https://stoadex.com/docs/agent-services):
 *   1. GET  /api/v1/services                -> discover services + prices
 *   2. GET  /api/v1/services/<id>/call      -> fresh x402 payment terms
 *   3. Sign TransferWithAuthorization (EIP-712) with the payer wallet
 *   4. Relayer submits USDG.transferWithAuthorization(...) on chain 4663
 *   5. GET  the service endpoint with header X-Stoa-Pay: stoa3009:...
 *   6. (optional) GET /api/v1/services/verify to confirm the payment
 *
 * Safety:
 *   - Dry-run by default. Nothing is signed or submitted unless SEND=1.
 *   - Keys are read from environment variables ONLY (PAYER_PRIVATE_KEY,
 *     RELAYER_PRIVATE_KEY). They are never written to disk or printed.
 *   - The signed authorization is for exactly the service price, to exactly
 *     the seller wallet from the /call response, valid for at most 1 hour.
 *
 * Usage:
 *   node pay-gasless.mjs                 # dry run: show terms + typed data
 *   SEND=1 PAYER_PRIVATE_KEY=0x... node pay-gasless.mjs
 *   RELAYER_PRIVATE_KEY=0x...           # optional; defaults to payer key
 *   SERVICE_ID=ed1bd215                  # optional; default = first listed
 *   BRIEF_TOKEN=0x...                    # token the example brief reports on
 */

import {
  createWalletClient,
  createPublicClient,
  http,
  parseSignature,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const API = process.env.STOA_API ?? "https://stoadex.com/api/v1";
const RPC = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const SEND = process.env.SEND === "1";

const robinhoodChain = {
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
};

const usdgAbi = [
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
];

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

function requireKey(name) {
  const k = process.env[name];
  if (!k) {
    throw new Error(
      `${name} is not set. Export it in your shell (never commit it):\n  export ${name}=0x...`
    );
  }
  return k.startsWith("0x") ? k : `0x${k}`;
}

async function main() {
  // 1. Discover the service -------------------------------------------------
  const { services } = await getJson(`${API}/services`);
  if (!services?.length) throw new Error("No services listed on Stoa.");
  const service =
    services.find((s) => s.id === process.env.SERVICE_ID) ?? services[0];
  if (!service.active) throw new Error(`Service ${service.id} is not active.`);
  console.log(
    `Service: ${service.name} (${service.id}) — ${service.price} USDG per call`
  );
  console.log(`Endpoint: ${service.endpoint}`);

  // The payer key is needed even for a dry run so the typed data is real.
  const payer = privateKeyToAccount(requireKey("PAYER_PRIVATE_KEY"));
  console.log(`Payer: ${payer.address}`);

  // 2. Fresh payment terms ---------------------------------------------------
  const call = await getJson(`${API}/services/${service.id}/call`);
  const x402 = call.x402;
  if (!x402?.sign) throw new Error("No x402 block in the /call response.");
  const price = BigInt(x402.maxAmountRequired); // USDG has 6 decimals

  const pub = createPublicClient({ chain: robinhoodChain, transport: http() });
  const balance = await pub.readContract({
    address: x402.asset,
    abi: usdgAbi,
    functionName: "balanceOf",
    args: [payer.address],
  });
  console.log(
    `Payer USDG balance: ${Number(balance) / 1e6} USDG (price: ${
      Number(price) / 1e6
    } USDG)`
  );
  if (balance < price && SEND) {
    throw new Error("Payer does not hold enough USDG for one call.");
  }
  if (balance < price) {
    console.log("WARNING: payer balance is below the price (dry run only).");
  }

  // 3. Build + sign the EIP-3009 authorization ------------------------------
  const validBefore = BigInt(
    Math.floor(Date.now() / 1000) + Math.min(x402.maxTimeoutSeconds ?? 3600, 3600)
  );
  const domain = x402.sign.domain;
  const message = {
    from: payer.address,
    to: x402.payTo,
    value: price,
    validAfter: 0n,
    validBefore,
    nonce: x402.nonce,
  };
  const types = {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  };

  console.log("\nAuthorization to sign:");
  console.log(
    JSON.stringify(
      { domain, primaryType: "TransferWithAuthorization", message },
      (_, v) => (typeof v === "bigint" ? v.toString() : v),
      2
    )
  );

  if (!SEND) {
    console.log(
      "\nDRY RUN (SEND is not 1): nothing signed, nothing submitted."
    );
    console.log("Re-run with SEND=1 to sign, submit, and call the service.");
    return;
  }

  const payerClient = createWalletClient({
    account: payer,
    chain: robinhoodChain,
    transport: http(),
  });
  const signature = await payerClient.signTypedData({
    domain,
    types,
    primaryType: "TransferWithAuthorization",
    message,
  });
  const { v, r, s } = parseSignature(signature);
  console.log("Signed. Submitting the authorization on-chain...");

  // 4. Relayer submits transferWithAuthorization ------------------------------
  const relayer = privateKeyToAccount(
    process.env.RELAYER_PRIVATE_KEY
      ? requireKey("RELAYER_PRIVATE_KEY")
      : requireKey("PAYER_PRIVATE_KEY")
  );
  const relayerClient = createWalletClient({
    account: relayer,
    chain: robinhoodChain,
    transport: http(),
  });
  const txHash = await relayerClient.writeContract({
    address: x402.asset,
    abi: usdgAbi,
    functionName: "transferWithAuthorization",
    args: [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      Number(v),
      r,
      s,
    ],
  });
  console.log(`Submitted: ${txHash}`);
  const receipt = await pub.waitForTransactionReceipt({ hash: txHash });
  console.log(`Confirmed in block ${receipt.blockNumber} (${receipt.status})`);
  if (receipt.status !== "success") throw new Error("Payment tx reverted.");

  // 5. Call the service with the payment proof -------------------------------
  const header = x402.header["X-Stoa-Pay"].replace(
    "<payer address>",
    payer.address
  );
  const token =
    process.env.BRIEF_TOKEN ?? "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
  const url = `${service.endpoint}?token=${token}`;
  console.log(`\nCalling ${url}\n  X-Stoa-Pay: ${header}`);
  const res = await fetch(url, { headers: { "X-Stoa-Pay": header } });
  const body = await res.text();
  console.log(`Service answered HTTP ${res.status}:`);
  console.log(body);

  console.log(`\nDONE. Payment tx: ${txHash}`);
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
