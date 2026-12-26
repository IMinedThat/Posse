import { useSyncExternalStore } from "react";

// The native window marks the document before asking the controller. A panel
// mounted during retries must wait too, even if it missed the first event.
const current = () => document.documentElement.dataset.vaultLock ?? "";
export const lockPending = () => current().startsWith("pending-");
function subscribe(update: () => void) {
  window.addEventListener("posse-vault-locking", update);
  window.addEventListener("posse-vault-locked", update);
  return () => {
    window.removeEventListener("posse-vault-locking", update);
    window.removeEventListener("posse-vault-locked", update);
  };
}
export function useVaultLock() {
  return useSyncExternalStore(subscribe, current, () => "");
}
