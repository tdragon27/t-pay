import { walletScope } from '@/utils/walletScope';
import { useWalletStore } from '@/store/walletStore';
// hooks/useSend.ts - handles Arc Testnet ERC-20 sends for supported T Pay assets

import { useState, useCallback } from 'react';
import { formatUnits, isAddress, parseUnits, type Hex } from 'viem';
import { matchesVaultReceipt, VAULT_FEE_CAP, type VaultTransfer } from '@/lib/vaultPolicy';
import { createVaultTransferClient, createArcWalletClient, getPublicClient, ERC20_ABI } from '@/lib/viemClient';
import { waitForSuccessfulReceipt } from '@/lib/transactionReceipt';
import { ARC_TESTNET_DEFAULTS } from '@/constants/chains';
import { getArcTestnetToken, type SupportedArcTokenSymbol } from '@/constants/tokens';
import { loadPrivateKey } from '@/lib/wallet';
import { ensureCriticalAuth } from '@/services/securityService';
import { addPendingTx, markPendingTx } from '@/services/pendingTxService';
import { createPaymentIntent, updatePaymentIntent } from '@/services/paymentIntentService';
import { recordActivity } from '@/services/activityService';
import { recordNotification } from '@/services/notificationService';
import { formatTokenAmount } from '@/utils/format';
import {
  ARC_DEFAULT_PRIORITY_FEE_PER_GAS,
  ARC_MIN_MAX_FEE_PER_GAS,
  addArcGasLimitBuffer,
  arcGasCostWei,
  hasEnoughNativeUsdc,
  maxSpendableUsdcRaw,
} from '@/utils/arcTransfer';

// Arc docs used: https://docs.arc.io/app-kit/send
// App Kit is kept for USDC send readiness; direct ERC-20 transfer is the safe
// path for all configured Arc Testnet assets (USDC, EURC, cirBTC).

export type SendStatus = 'idle' | 'signing' | 'broadcasting' | 'confirming' | 'pending' | 'success' | 'error';

export interface SendResult {
  txHash: string;
  status: 'success' | 'pending' | 'error';
  error?: string;
}

interface SendTokenOptions {
  tokenSymbol?: SupportedArcTokenSymbol;
  vaultMove?: VaultTransfer;
}

function errorDetails(err: any): string {
  const messages: string[] = [];
  let current = err;
  for (let depth = 0; current && depth < 4; depth += 1) {
    for (const value of [current.shortMessage, current.message, current.details]) {
      if (typeof value === 'string' && value.trim()) messages.push(value.trim());
    }
    current = current.cause;
  }
  return messages.join(' | ');
}

function isRevertedTransaction(err: any): boolean {
  return /mined but reverted|transaction reverted|execution reverted/i.test(errorDetails(err));
}

function compactErrorMessage(err: any, submitted = false) {
  const details = errorDetails(err);
  const normalized = details.toLowerCase();

  if (submitted && !isRevertedTransaction(err)) {
    return 'Transaction submitted. Arc RPC confirmation is temporarily unavailable. Check the explorer before sending again.';
  }
  if (/user rejected|user denied|rejected the request|request rejected/.test(normalized)) {
    return 'Transaction cancelled. You rejected the signing request.';
  }
  if (/insufficient funds|exceeds the balance|gas required exceeds/.test(normalized)) {
    return 'Not enough USDC to cover the transfer and Arc network fee.';
  }
  if (/arc gas reserve|arc network fee after reserving gas/.test(normalized)) {
    return err?.message ?? 'Not enough USDC to cover the transfer and Arc network fee.';
  }
  if (isRevertedTransaction(err)) {
    return 'Transaction reverted on Arc Testnet. No tokens were sent, but a network fee may have been charged. Open ArcScan to verify it.';
  }
  if (/rpc request failed|http request failed|fetch failed|timed out|timeout|429|rate limit/.test(normalized)) {
    return 'Arc Testnet RPC is temporarily busy. No transaction was submitted. Please wait a few seconds and try again.';
  }

  const message = err?.shortMessage ?? err?.message ?? 'Transaction failed. Please try again.';
  if (typeof message !== 'string') return 'Transaction failed. Please try again.';
  return message.split('\n')[0]?.trim() || 'Transaction failed. Please try again.';
}

export function useSend() {
  const expectedSender = useWalletStore(state => state.address);
  const [status, setStatus] = useState<SendStatus>('idle');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sendToken = useCallback(async (
    toAddress: string,
    amountStr: string,
    options: SendTokenOptions = {},
  ): Promise<SendResult> => {
    const scope = walletScope();
    setStatus('idle');
    setError(null);
    setTxHash(null);

    const token = getArcTestnetToken(options.tokenSymbol ?? 'USDC');
    const tokenSymbol = token.symbol;
    let hash: Hex | null = null;
    let signedHash: Hex | undefined;
    let intentId: string | undefined;
    let senderAddress: `0x${string}` | undefined;
    const normalizedAmount = amountStr.trim();

    try {
      if (!isAddress(toAddress)) throw new Error('Recipient address is not a valid EVM address.');
      const unlocked = await ensureCriticalAuth();
      if (!unlocked) throw new Error('Wallet unlock is required before sending.');

      const move = options.vaultMove;

      const amount = parseUnits(normalizedAmount, token.decimals);
      if (amount <= 0n) throw new Error('Amount must be greater than 0.');

      setStatus('signing');
      const publicClient = getPublicClient();
      if (move && (move.from !== expectedSender || move.to !== toAddress || move.amount !== amount ||
          move.symbol !== tokenSymbol || await publicClient.getChainId() !== ARC_TESTNET_DEFAULTS.CHAIN_ID)) {
        throw new Error('Vault transfer changed. Please review it again on Arc Testnet.');
      }
      const walletClient = move
        ? await createVaultTransferClient(move, value => { signedHash = value; })
        : createArcWalletClient(await loadPrivateKey(expectedSender));
      const account = walletClient.account!;
      senderAddress = account.address;

      const intent = await createPaymentIntent({
        type: 'transfer',
        amount: normalizedAmount,
        tokenSymbol,
        receiverWallet: toAddress as `0x${string}`,
        senderWallet: account.address,
        chainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
        note: `Arc Testnet ${tokenSymbol} transfer`,
        label: `Send ${normalizedAmount} ${tokenSymbol}`,
      });
      intentId = intent.id;
      await updatePaymentIntent(intentId, { status: 'awaiting_user_confirmation' });

      const balance = await publicClient.readContract({
        address: token.contractAddress,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [account.address],
      }) as bigint;

      if (amount > balance) {
        throw new Error(`Insufficient balance. You have ${formatTokenAmount(balance, token.decimals, token.displayDecimals)} ${tokenSymbol}.`);
      }

      const transferRequest = {
        address: token.contractAddress,
        abi: ERC20_ABI,
        functionName: 'transfer',
        args: [toAddress as `0x${string}`, amount],
        account: account.address,
      } as const;

      const simulation = await publicClient.simulateContract(transferRequest);
      if (move && simulation.result !== true) throw new Error('The Vault transfer simulation failed.');

      const estimatedGas = await publicClient.estimateContractGas(transferRequest);
      const gasLimit = addArcGasLimitBuffer(estimatedGas);
      let maxFeePerGas = ARC_MIN_MAX_FEE_PER_GAS;
      let maxPriorityFeePerGas = ARC_DEFAULT_PRIORITY_FEE_PER_GAS;

      try {
        const fees = await publicClient.estimateFeesPerGas();
        if (fees.maxFeePerGas && fees.maxFeePerGas > maxFeePerGas) {
          maxFeePerGas = fees.maxFeePerGas;
        }
        if (fees.maxPriorityFeePerGas && fees.maxPriorityFeePerGas > maxPriorityFeePerGas) {
          maxPriorityFeePerGas = fees.maxPriorityFeePerGas;
        }
      } catch {
        const gasPrice = await publicClient.getGasPrice();
        if (gasPrice > maxFeePerGas) maxFeePerGas = gasPrice;
      }

      if (maxPriorityFeePerGas > maxFeePerGas) {
        maxPriorityFeePerGas = maxFeePerGas;
      }

      if (move && arcGasCostWei(gasLimit, maxFeePerGas) > VAULT_FEE_CAP) {
        throw new Error('Arc network fee exceeds the Vault limit. Try again later.');
      }
      const nativeBalanceWei = await publicClient.getBalance({ address: account.address });
      if (!hasEnoughNativeUsdc({
        nativeBalanceWei,
        transferAmountRaw: amount,
        tokenSymbol,
        gasLimit,
        maxFeePerGas,
      })) {
        const feeUsd = formatUnits(arcGasCostWei(gasLimit, maxFeePerGas), 18);
        if (tokenSymbol === 'USDC') {
          const spendableRaw = maxSpendableUsdcRaw(balance);
          throw new Error(
            `Not enough USDC after reserving the Arc network fee (~${Number(feeUsd).toFixed(4)} USDC). ` +
            `Try ${formatTokenAmount(spendableRaw, token.decimals, token.displayDecimals)} USDC or less.`,
          );
        }
        throw new Error(
          `Not enough native USDC for the Arc network fee (~${Number(feeUsd).toFixed(4)} USDC). Use the faucet, then try again.`,
        );
      }

      setStatus('broadcasting');
      await updatePaymentIntent(intentId, { status: 'submitting' });
      // Never retry through a second provider after an ambiguous broadcast error.
      // One deterministic submission prevents accidental duplicate payments.
      const rpcHash = await walletClient.writeContract({
        account,
        address: token.contractAddress,
        abi: ERC20_ABI,
        functionName: 'transfer',
        args: [toAddress as `0x${string}`, amount],
        gas: gasLimit,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });

      if (move && signedHash !== rpcHash) throw new Error('Unexpected transaction hash from Arc RPC.');
      hash = rpcHash;
      setTxHash(hash);
      await updatePaymentIntent(intentId, { status: 'submitted', txHash: hash });

      await addPendingTx({
        txHash: hash,
        type: 'send',
        label: `Send ${normalizedAmount} ${tokenSymbol}`,
        explorerUrl: `${process.env.EXPO_PUBLIC_ARC_EXPLORER ?? ARC_TESTNET_DEFAULTS.EXPLORER_URL}/tx/${hash}`,
        metadata: { to: toAddress, amount: normalizedAmount, token: tokenSymbol, paymentIntentId: intentId },
      }, scope);

      await updatePaymentIntent(intentId, { status: 'pending', txHash: hash });
      await recordActivity({
        id: `intent_${intentId}`,
        type: 'send',
        amount: normalizedAmount,
        token: tokenSymbol,
        direction: 'outgoing',
        status: 'pending',
        timestamp: Date.now(),
        txHash: hash,
        sourceFeature: 'send',
        counterparty: toAddress,
        label: `Send ${normalizedAmount} ${tokenSymbol}`,
        paymentIntentId: intentId,
      }, scope);

      setStatus('confirming');
      const receipt = await waitForSuccessfulReceipt(publicClient, hash);
      if (move && !matchesVaultReceipt(move, hash, receipt)) {
        throw new Error('Vault transfer is not verified. Check the transaction on ArcScan before retrying.');
      }
      await markPendingTx(hash, 'confirmed', scope);
      await updatePaymentIntent(intentId, { status: 'confirmed', txHash: hash, paidAt: Date.now() });
      await recordActivity({
        id: `intent_${intentId}`,
        type: 'send',
        amount: normalizedAmount,
        token: tokenSymbol,
        direction: 'outgoing',
        status: 'confirmed',
        timestamp: Date.now(),
        txHash: hash,
        sourceFeature: 'send',
        counterparty: toAddress,
        label: `Send ${normalizedAmount} ${tokenSymbol}`,
        paymentIntentId: intentId,
      }, scope);
      void recordNotification({
        type: 'payment',
        title: 'Payment sent',
        message: `${normalizedAmount} ${tokenSymbol} sent on Arc Testnet.`,
        route: '/history',
        data: { txHash: hash, to: toAddress, amount: normalizedAmount, token: tokenSymbol },
        silent: true,
      }, scope);
      setStatus('success');

      return { txHash: hash, status: 'success' };
    } catch (err: any) {
      const uncertain = !hash && !!signedHash;
      if (uncertain && signedHash) {
        hash = signedHash;
        setTxHash(hash);
      }
      const submittedButUnconfirmed = uncertain || (Boolean(hash) && !isRevertedTransaction(err));
      const message = uncertain
        ? 'Signed, but submission is uncertain. Check ArcScan and both balances before sending again.'
        : options.vaultMove && submittedButUnconfirmed
          ? 'Transfer submitted but not verified. Check ArcScan before sending again.'
          : compactErrorMessage(err, submittedButUnconfirmed);

      if (submittedButUnconfirmed && hash) {
        await addPendingTx({
          txHash: hash,
          type: 'send',
          label: `Send ${normalizedAmount} ${tokenSymbol}`,
          explorerUrl: `${process.env.EXPO_PUBLIC_ARC_EXPLORER ?? ARC_TESTNET_DEFAULTS.EXPLORER_URL}/tx/${hash}`,
          metadata: { to: toAddress, amount: normalizedAmount, token: tokenSymbol, paymentIntentId: intentId },
        }, scope).catch(() => undefined);
        if (intentId) {
          await updatePaymentIntent(intentId, { status: 'pending', txHash: hash }).catch(() => undefined);
          await recordActivity({
            id: `intent_${intentId}`,
            type: 'send',
            amount: normalizedAmount,
            token: tokenSymbol,
            direction: 'outgoing',
            status: 'pending',
            timestamp: Date.now(),
            txHash: hash,
            sourceFeature: 'send',
            counterparty: toAddress,
            label: `Send ${normalizedAmount} ${tokenSymbol}`,
            paymentIntentId: intentId,
            metadata: { confirmationError: message, senderAddress },
          }, scope).catch(() => undefined);
        }
        setError(message);
        setStatus('pending');
        return { txHash: hash, status: 'pending', error: message };
      }

      if (hash) await markPendingTx(hash, 'failed', scope);

      if (intentId) {
        await updatePaymentIntent(intentId, { status: 'failed', txHash: hash ?? undefined, failureReason: message });
        await recordActivity({
          id: `intent_${intentId}`,
          type: 'send',
          amount: normalizedAmount,
          token: tokenSymbol,
          direction: 'outgoing',
          status: 'failed',
          timestamp: Date.now(),
          txHash: hash ?? undefined,
          sourceFeature: 'send',
          counterparty: toAddress,
          label: `Send ${normalizedAmount} ${tokenSymbol}`,
          paymentIntentId: intentId,
          metadata: { error: message, senderAddress },
        }, scope);
      }

      void recordNotification({
        type: 'payment',
        title: 'Payment failed',
        message,
        route: '/send',
        data: { txHash: hash, to: toAddress, amount: normalizedAmount, token: tokenSymbol },
        silent: true,
      }, scope);
      setError(message);
      setStatus('error');
      return { txHash: '', status: 'error', error: message };
    }
  }, [expectedSender]);

  const sendUsdc = useCallback((toAddress: string, amountStr: string) => sendToken(toAddress, amountStr, { tokenSymbol: 'USDC' }), [sendToken]);

  const reset = useCallback(() => {
    setStatus('idle');
    setTxHash(null);
    setError(null);
  }, []);

  return { sendToken, sendUsdc, status, txHash, error, reset };
}

