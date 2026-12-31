import { useCallback, useEffect, useState } from 'react';

export function usePWAUpdate() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updateFn, setUpdateFn] = useState<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return;
        const updateSW = registerSW({
          immediate: false,
          onNeedRefresh() {
            setNeedRefresh(true);
          },
          onRegisterError(err: unknown) {
            console.warn('Service worker registration skipped:', err);
          },
        });
        setUpdateFn(() => updateSW);
      })
      .catch(() => {
        // Service worker disabled in current dev mode
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const applyUpdate = useCallback(() => {
    if (updateFn) {
      updateFn(true);
    } else {
      window.location.reload();
    }
  }, [updateFn]);

  return {
    needRefresh,
    applyUpdate,
    dismissUpdate: () => setNeedRefresh(false),
  };
}
