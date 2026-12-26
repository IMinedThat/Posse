// A delayed retry or acknowledgement cannot supersede a newer lock request.
// The document remembers the state even while Settings is closed.
function vaultLock(generation, confirmed) {
  const view = document.documentElement.dataset;
  const [state, number] = (view.vaultLock ?? "initial-0").split("-");
  if (generation < Number(number)) return;
  if (generation === Number(number) && (state === "locked" || !confirmed))
    return;
  view.vaultLock = (confirmed ? "locked-" : "pending-") + generation;
  window.dispatchEvent(
    new Event(confirmed ? "posse-vault-locked" : "posse-vault-locking"),
  );
}
