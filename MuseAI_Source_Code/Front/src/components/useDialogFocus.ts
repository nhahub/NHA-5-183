import { useEffect } from "react";

/** Keep keyboard exploration inside the topmost open dialog. */
export function useDialogFocus(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const top = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-scene-panel])')).at(
        -1,
      );
    const elements = (dialog: HTMLElement) =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),audio[controls],[tabindex="0"]',
        ),
      ).filter((el) => el.getClientRects().length > 0);
    const frame = requestAnimationFrame(() => {
      const dialog = top();
      if (dialog && !dialog.contains(document.activeElement))
        elements(dialog)[0]?.focus();
    });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const dialog = top();
      if (!dialog) return;
      const controls = elements(dialog);
      const first = controls[0],
        last = controls.at(-1);
      if (!first) {
        event.preventDefault();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", trap);
    };
  }, [active]);
}
