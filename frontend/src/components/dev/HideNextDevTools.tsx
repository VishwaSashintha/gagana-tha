'use client';

import { useEffect } from 'react';

export function HideNextDevTools() {
  useEffect(() => {
    const hideDevTools = () => {
      document.querySelectorAll('nextjs-portal').forEach((portal) => portal.remove());
    };

    hideDevTools();
    const observer = new MutationObserver(hideDevTools);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
