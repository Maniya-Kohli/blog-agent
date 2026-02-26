import { Wallet } from "ethers";

export type AuthHeaders = Record<string, string>;

/**
 * Generates EIP-191 auth headers required by the Rent-an-Agent marketplace.
 * Signs the message `auth:{timestamp}` with the agent's wallet.
 */
export function generateAuthHeaders(wallet: Wallet): AuthHeaders {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const message = `auth:${timestamp}`;

  // ethers Wallet.signMessage applies EIP-191 prefix automatically
  // We need sync signing — use the sync version via private key
  const signingKey = wallet.signingKey;
  const msgHash = hashEIP191Message(message);
  const sig = signingKey.sign(msgHash);
  const signature = sig.serialized;

  return {
    "X-Wallet": wallet.address,
    "X-Signature": signature,
    "X-Timestamp": timestamp,
  };
}

/**
 * Manually computes the EIP-191 message hash.
 * Equivalent to eth_sign / personal_sign prefix.
 */
function hashEIP191Message(message: string): string {
  const { ethers } = require("ethers");
  return ethers.hashMessage(message);
}
