import { copyToClipboard } from '@/utils/copyToClipboard';

interface CopyWalletOptions {
  title?: string;
}

export async function copyWalletAddress(address?: string | null, options: CopyWalletOptions = {}): Promise<boolean> {
  return copyToClipboard(address, {
    successMessage: options.title ?? 'Wallet address copied',
    emptyMessage: 'No wallet address to copy',
    errorMessage: 'Could not copy wallet address',
  });
}
