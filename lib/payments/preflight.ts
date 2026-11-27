import "server-only";
import { formatEther, formatUnits, erc20Abi, type Address } from "viem";
import { estimateTotalFee } from "viem/op-stack";
import type { Types } from "tronweb";
import { networks, nileId } from "@/lib/blockchain/networks";
import { tronHex } from "@/lib/blockchain/tron-address";
import { AppError } from "@/lib/http";
import type { PaymentTerms } from "./adapter";
import { baseClient, baseData, nilePost, nileTransferIndex } from "./verify";

export async function baseReadiness(terms: PaymentTerms) {
  const client = baseClient();
  if (terms.chainId !== 84532 || terms.token !== networks[84532].token || await client.getChainId() !== 84532) {
    throw new AppError(503, "rpc_network_mismatch", "Base Sepolia verification is unavailable.");
  }
  const account = terms.payer as Address;
  const token = terms.token as Address;
  const [available, eth] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    client.getBalance({ address: account }),
  ]);
  if (available < BigInt(terms.amountAtomic)) throw new AppError(409, "insufficient_token",
    "This wallet has " + formatUnits(available, 6) + " test USDC. Fund it on Base Sepolia before retrying.");
  if (eth === 0n) throw new AppError(409, "insufficient_fee", "This wallet has no Base Sepolia ETH for network fees. Add test ETH before retrying.");
  const data = baseData(terms);
  try {
    const fee = await estimateTotalFee(client, { account, to: token, data, value: 0n });
    // Leave a small margin for changes in the L1 and L2 fees before approval.
    if (eth < (fee * 120n + 99n) / 100n) throw new AppError(409, "insufficient_fee",
      "This wallet needs more Base Sepolia ETH. Estimated network fee: " + formatEther(fee) + " ETH.");
    return { data, fee: formatEther(fee) + " ETH" };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(409, "fee_estimate_unavailable",
      "Base Sepolia could not simulate this transfer and estimate its fee. Check the wallet and try again before approving.");
  }
}

type ConstantResult = { result?: { result?: boolean }; energy_used?: number; constant_result?: string[];
  logs?: Parameters<typeof nileTransferIndex>[0] };
type Resources = { EnergyLimit?: number; EnergyUsed?: number; NetLimit?: number; NetUsed?: number; freeNetLimit?: number; freeNetUsed?: number };
const uint = (value?: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : 0n;
const remaining = (limit?: number, used?: number) => uint(limit) > uint(used) ? uint(limit) - uint(used) : 0n;
const word = (hex: string) => hex.padStart(64, "0");
const availableValue = (proof: ConstantResult) => {
  const data = proof.constant_result?.[0];
  return proof.result?.result && data && /^[0-9a-f]{64}$/i.test(data) ? BigInt("0x" + data) : undefined;
};

export async function nileReadiness(terms: PaymentTerms, transaction: Types.Transaction) {
  if (terms.chainId !== nileId || terms.token !== networks[nileId].token) throw new AppError(503, "rpc_network_mismatch", "TRON Nile is unavailable.");
  const payer = tronHex(terms.payer);
  const token = tronHex(terms.token);
  const query = { owner_address: payer, contract_address: token, visible: false };
  const [balance, account, resources, chain] = await Promise.all([
    nilePost<ConstantResult>("/wallet/triggerconstantcontract", { ...query, function_selector: "balanceOf(address)", parameter: word(payer.slice(2)) }),
    nilePost<{ address?: string; balance?: number }>("/wallet/getaccount", { address: payer }),
    nilePost<Resources>("/wallet/getaccountresource", { address: payer }),
    nilePost<{ chainParameter?: { key: string; value?: number }[] }>("/wallet/getchainparameters", {}),
  ]);
  if (!account.address) throw new AppError(409, "wallet_inactive", "Activate this wallet on TRON Nile before paying.");
  const tokens = availableValue(balance);
  if (tokens === undefined || !chain.chainParameter) throw new AppError(503, "fee_estimate_unavailable", "TRON Nile could not check the wallet balance and network fees.");
  if (tokens < BigInt(terms.amountAtomic)) throw new AppError(409, "insufficient_token",
    "This wallet has " + formatUnits(tokens, 6) + " test USDT. Fund it on Nile before retrying.");

  const simulation = await nilePost<ConstantResult>("/wallet/triggerconstantcontract", {
    ...query, function_selector: "transfer(address,uint256)",
    parameter: word(tronHex(terms.recipient).slice(2)) + word(BigInt(terms.amountAtomic).toString(16)),
  });
  // Nile's TetherToken transfer ABI declares no return value. Require the exact simulated event.
  if (!simulation.result?.result || !simulation.energy_used || nileTransferIndex(simulation.logs ?? [], terms) === undefined) {
    throw new AppError(409, "fee_estimate_unavailable", "TRON Nile could not successfully simulate this USDT transfer. Check your wallet before approving.");
  }
  const prices = new Map(chain.chainParameter.map(({ key, value }) => [key, uint(value)]));
  const energyPrice = prices.get("getEnergyFee");
  const bandwidthPrice = prices.get("getTransactionFee");
  const memoFee = prices.get("getMemoFee");
  if (energyPrice === undefined || bandwidthPrice === undefined || memoFee === undefined) {
    throw new AppError(503, "fee_estimate_unavailable", "TRON Nile did not return the current network fee parameters.");
  }
  const energyWorstCase = (uint(simulation.energy_used) * 120n + 99n) / 100n;
  const energyAvailable = remaining(resources.EnergyLimit, resources.EnergyUsed);
  const energyFee = (energyWorstCase > energyAvailable ? energyWorstCase - energyAvailable : 0n) * energyPrice;
  const signedSize = BigInt(transaction.raw_data_hex.length / 2 + 135);
  const hasBandwidth = remaining(resources.NetLimit, resources.NetUsed) >= signedSize
    || remaining(resources.freeNetLimit, resources.freeNetUsed) >= signedSize;
  const expectedFee = energyFee + (hasBandwidth ? 0n : signedSize * bandwidthPrice) + memoFee;
  if (energyWorstCase * energyPrice > uint(transaction.raw_data.fee_limit)) throw new AppError(409, "fee_estimate_unavailable",
    "The simulated Nile Energy cost exceeds the checkout fee limit. Try again when network costs are lower.");
  if (uint(account.balance) < expectedFee) throw new AppError(409, "insufficient_fee",
    "This wallet needs more Nile TRX or Energy. Estimated network fee allowance: " + formatUnits(expectedFee, 6) + " TRX.");
  return { fee: formatUnits(expectedFee, 6) + " TRX" };
}
