'use client';
import { useEffect, useRef } from 'react';

// A USB / Bluetooth scanner is a very fast keyboard that ends with Enter. This catches such a burst wherever
// the cursor is, puts the box it landed in back to what it was, and hands the code to onCode.
const MAX_GAP_MS = 50; // people do not type this fast, scanners do
const MIN_LENGTH = 4;

export function useScanner(onCode) {
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    let code = ''; let last = 0; let el = null; let before = null;
    const onKey = (e) => {
      if (document.querySelector('[aria-modal="true"]')) { code = ''; return; } // dialogs handle their own boxes
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) { code = ''; return; }
      const fast = e.timeStamp - last <= MAX_GAP_MS;
      if (e.key.length === 1) {
        if (!fast || e.target !== el) { code = ''; el = e.target; before = el.value; } // value before this character
        code += e.key; last = e.timeStamp;
        return;
      }
      if (e.key !== 'Enter') return; // Shift etc.
      const scanned = fast && code.length >= MIN_LENGTH ? code.trim() : '';
      code = '';
      if (!scanned) return;
      e.preventDefault(); e.stopPropagation();
      restore(el, before);
      cb.current(scanned);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

// Set the old value the way React notices it.
function restore(el, value) {
  const isSelect = el instanceof HTMLSelectElement;
  if (!(isSelect || el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'file'].includes(el.type)))) return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
  el.dispatchEvent(new Event(isSelect ? 'change' : 'input', { bubbles: true }));
}
