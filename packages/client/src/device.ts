/** Touch device: its keyboard has no Esc, Tab, Ctrl or arrows, hence the key bar. */
export const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

/** On the Mac, Cmd is the modifier for copy and paste, elsewhere Ctrl+Shift. */
export const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/**
 * Copies even without `navigator.clipboard`, which only exists in a secure
 * context (localhost or https), not on `http://<address in the home network>`.
 * `execCommand("copy")` is deprecated but works everywhere. false = nothing
 * worked, the caller should leave the event to the browser.
 */
export function copyText(text: string): boolean {
  if (!text) return false;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => execCommandCopy(text));
    return true;
  }
  return execCommandCopy(text);
}

function execCommandCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  // Has to be "visible": with display:none or visibility:hidden nothing gets copied
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(ta);
  const sel = document.getSelection();
  const prev = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  ta.select();
  ta.setSelectionRange(0, text.length); // select() alone is not always enough on iOS
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  if (sel && prev) {
    sel.removeAllRanges();
    sel.addRange(prev);
  }
  return ok;
}

/**
 * Reads the clipboard, which needs a secure context. null = open the paste
 * dialog and let the browser do it: there Cmd+V is a real gesture in a real field.
 */
export async function readClipboard(): Promise<string | null> {
  try {
    if (navigator.clipboard?.readText) return await navigator.clipboard.readText();
  } catch {
    /* permission denied */
  }
  return null;
}
