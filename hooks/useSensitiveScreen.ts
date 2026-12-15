import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';

/** Hides recovery UI on blur/background and invalidates pending reveal operations.
 * This is a privacy curtain, not an OS screenshot/recording prevention guarantee.
 */
export function useSensitiveScreen(onHide: () => void) {
  const callback = useRef(onHide);
  callback.current = onHide;
  const focused = useRef(false);
  const active = useRef(AppState.currentState !== 'background');
  const revision = useRef(0);
  const [covered, setCovered] = useState(false);
  const [privacyRevision, setPrivacyRevision] = useState(0);
  const hide = useCallback(() => {
    revision.current += 1;
    setPrivacyRevision(revision.current);
    setCovered(true);
    callback.current();
  }, []);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; hide(); };
  }, [hide]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      active.current = state === 'active';
      if (!active.current) hide();
    });
    const onVisibility = () => {
      active.current = document.visibilityState === 'visible';
      if (!active.current) hide();
    };
    const onBlur = () => { active.current = false; hide(); };
    const onFocus = () => { active.current = true; };
    if (Platform.OS === 'web') {
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', onFocus);
    }
    return () => {
      subscription.remove();
      if (Platform.OS === 'web') {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('focus', onFocus);
      }
    };
  }, [hide]);
  return {
    covered, privacyRevision, hide,
    resume: () => { if (active.current && focused.current) setCovered(false); },
    ticket: () => revision.current,
    isCurrent: (ticket: number) => focused.current && active.current && ticket === revision.current,
  };
}
