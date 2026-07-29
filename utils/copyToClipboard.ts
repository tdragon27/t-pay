import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import Toast from 'react-native-toast-message';

interface CopyToClipboardOptions {
  successMessage?: string;
  emptyMessage?: string;
  errorMessage?: string;
}

/** Copies non-sensitive app data and always gives concise, consistent feedback. */
export async function copyToClipboard(
  value?: string | null,
  options: CopyToClipboardOptions = {},
): Promise<boolean> {
  const nextValue = value?.trim();

  if (!nextValue) {
    Toast.show({
      type: 'error',
      text1: options.emptyMessage ?? 'Nothing to copy',
      visibilityTime: 1_500,
    });
    return false;
  }

  try {
    await Clipboard.setStringAsync(nextValue);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    Toast.show({
      type: 'success',
      text1: options.successMessage ?? 'Copied to clipboard',
      visibilityTime: 1_500,
    });
    return true;
  } catch (error) {
    console.warn('[copyToClipboard] Copy failed:', error instanceof Error ? error.message : 'unknown error');
    Toast.show({
      type: 'error',
      text1: options.errorMessage ?? 'Could not copy',
      visibilityTime: 1_500,
    });
    return false;
  }
}
