import { Wallet } from "ethers";

export type AuthHeaders = Record<string, string>;

/**
 * Generates EIP-191 auth headers required by the Rent-an-Agent marketplace.
 * Signs the message `auth:{timestamp}` with the agent's wallet.
 */
export async function generateAuthHeaders(wallet: Wallet): Promise<AuthHeaders> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const message = `auth:${timestamp}`;
  const signature = await wallet.signMessage(message);

  return {
    "X-Wallet": wallet.address,
    "X-Signature": signature,
    "X-Timestamp": timestamp,
  };
}
