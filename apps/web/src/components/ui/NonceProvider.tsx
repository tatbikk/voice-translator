'use client';

import { setNonce } from 'get-nonce';
import { useState, type ReactNode } from 'react';

// Radix overlays inject a <style> element when they open; get-nonce gives it the
// request's nonce, so the content security policy can stay strict (no
// 'unsafe-inline'). The policy that governs the page is the one of its first
// load: a refresh of the page's data comes with the nonce of its own answer,
// which that policy refuses, so the first one is kept (F8-05).
export function NonceProvider({ nonce, children }: { nonce: string; children: ReactNode }) {
  const [first] = useState(nonce);
  if (first) setNonce(first);
  return <>{children}</>;
}
