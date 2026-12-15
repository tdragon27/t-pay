import React, { useId, useState } from 'react';
import {
  InputAccessoryView,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput as RNTextInput,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Colors, FontFamily, FontSize, Layout, Radius, Spacing, Typography } from '@/constants/theme';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string | null;
  containerStyle?: StyleProp<ViewStyle>;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  onRightIconPress?: () => void;
  hint?: string;
}

function needsDoneAccessory(keyboardType?: TextInputProps['keyboardType']) {
  if (!keyboardType) return false;
  return ['decimal-pad', 'number-pad', 'numeric', 'phone-pad'].includes(String(keyboardType));
}

export function Input({
  label,
  error,
  containerStyle,
  leftIcon,
  rightIcon,
  onRightIconPress,
  hint,
  style,
  keyboardType,
  returnKeyType,
  blurOnSubmit,
  onSubmitEditing,
  inputAccessoryViewID,
  multiline,
  onFocus,
  onBlur,
  ...rest
}: InputProps) {
  const [focused, setFocused] = useState(false);
  const numericInput = needsDoneAccessory(keyboardType);
  const id = useId();
  const accessoryId = inputAccessoryViewID ?? (Platform.OS === 'ios' && numericInput ? id : undefined);

  const handleSubmitEditing: TextInputProps['onSubmitEditing'] = (event) => {
    onSubmitEditing?.(event);
    if (!multiline) Keyboard.dismiss();
  };

  return (
    <View style={[styles.container, containerStyle]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={[
        styles.inputWrap,
        !!rightIcon && styles.withSuffix,
        !!error && styles.invalid,
        focused && styles.focused,
      ]}>
        {leftIcon}
        <RNTextInput
          accessibilityLabel={label}
          style={[styles.input, numericInput && styles.numeric, multiline && styles.multilineInput, style]}
          underlineColorAndroid="transparent"
          placeholderTextColor={Colors.text3}
          selectionColor={Colors.primary}
          keyboardType={keyboardType}
          returnKeyType={returnKeyType || 'done'}
          blurOnSubmit={blurOnSubmit !== undefined ? blurOnSubmit : !multiline}
          onSubmitEditing={handleSubmitEditing}
          inputAccessoryViewID={accessoryId}
          multiline={multiline}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...rest}
        />
        {rightIcon && onRightIconPress ? (
          <TouchableOpacity accessibilityRole="button" onPress={onRightIconPress} style={styles.rightIcon} activeOpacity={0.7}>
            {rightIcon}
          </TouchableOpacity>
        ) : rightIcon}
      </View>

      {Platform.OS === 'ios' && numericInput && accessoryId ? (
        <InputAccessoryView nativeID={accessoryId}>
          <View style={styles.accessoryBar}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Done editing" style={styles.doneButton} onPress={Keyboard.dismiss} activeOpacity={0.75}>
              <Text style={styles.doneText}>Done</Text>
            </TouchableOpacity>
          </View>
        </InputAccessoryView>
      ) : null}

      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minWidth: 0, gap: 6 },
  label: {
    ...Typography.label,
    color: Colors.text2,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.elevated,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
    minHeight: Layout.controlHeight,
  },
  withSuffix: { paddingRight: Spacing.sm },
  invalid: { borderColor: Colors.error },
  focused: { borderColor: Colors.primary },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: Layout.controlHeight - 2,
    padding: 0,
    textAlignVertical: 'center',
    fontSize: 16,
    color: Colors.text1,
    fontFamily: FontFamily.body,
    // Chromium can still draw its "auto" outline at width 0. Only the outer frame indicates focus.
    ...(Platform.OS === 'web' ? { outlineStyle: 'solid' as const, outlineWidth: 0 } : {}),
  },
  numeric: {
    fontSize: FontSize.lg,
    fontFamily: FontFamily.bodyMedium,
    fontVariant: ['tabular-nums'],
  },
  multilineInput: {
    minHeight: 96,
    lineHeight: 22,
    paddingVertical: 12,
    textAlignVertical: 'top',
  },
  rightIcon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  accessoryBar: {
    minHeight: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 14,
    backgroundColor: '#042922',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  doneButton: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: Radius.full,
    backgroundColor: 'rgba(108,244,213,0.14)',
  },
  doneText: {
    color: Colors.primary,
    fontSize: FontSize.sm,
    fontFamily: FontFamily.bodySemiBold,
  },
  error: {
    fontSize: FontSize.xs,
    color: Colors.error,
    fontFamily: FontFamily.body,
    marginTop: 2,
  },
  hint: {
    fontSize: FontSize.xs,
    color: Colors.text3,
    fontFamily: FontFamily.body,
    marginTop: 2,
  },
});
