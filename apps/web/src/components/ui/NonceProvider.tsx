'use client';

import { setNonce } from 'get-nonce';
import { useState, type ReactNode } from 'react';

// Radix overlays inject a <style> element when they open; get-nonce gives it the
// request's nonce, so the content security policy can stay strict (no
// 'unsafe-inline'). The document keeps the policy it was loaded with: refreshed in place, it is given the nonce of another request,
// which that policy refuses, so the first one stays.
export function NonceProvider({ nonce, children }: { nonce: string; children: ReactNode }) {
  const [loaded] = useState(nonce);
  if (loaded) setNonce(loaded);
  return <>{children}</>;
}
