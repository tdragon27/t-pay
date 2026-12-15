import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, type Hex } from 'viem';
import { checkVaultTransaction, type VaultTransfer } from './vaultPolicy';

export function signingAccount(key: Hex, authorize: (address: Hex) => Promise<void>) {
  const account = privateKeyToAccount(key);
  // Viem can sign well after simulation or quote retrieval. Check again at that boundary.
  function guard<T extends (...args: any[]) => Promise<any>>(sign: T): T {
    return (async (...args: Parameters<T>) => {
      await authorize(account.address);
      return sign(...args);
    }) as T;
  }
  return {
    ...account,
    sign: guard(account.sign),
    signMessage: guard(account.signMessage),
    signTypedData: guard(account.signTypedData),
    signTransaction: guard(account.signTransaction),
    signAuthorization: guard(account.signAuthorization),
  };
}

export function vaultSigningAccount(
  key: Hex, move: VaultTransfer, authorize: (address: Hex) => Promise<void>, onSigned?: (hash: Hex) => void,
) {
  const account = privateKeyToAccount(key);
  let used = false;
  async function deny(): Promise<never> {
    throw new Error('Vault only signs one reviewed token transfer.');
  }
  const signTransaction: typeof account.signTransaction = async (tx, options) => {
    if (used || options?.serializer || account.address !== move.from) return deny();
    used = true;
    const request = { ...tx };
    await authorize(account.address);
    checkVaultTransaction(move, request);
    const signed = await account.signTransaction(request);
    // A timeout after submission must not be mistaken for a failed transfer.
    onSigned?.(keccak256(signed));
    return signed;
  };
  return { ...account, signTransaction, sign: deny, signAuthorization: deny, signMessage: deny, signTypedData: deny };
}
