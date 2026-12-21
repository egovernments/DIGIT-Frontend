// Adds "keyboard-nav" to <html> while the user moves with Tab and removes it on mouse/touch,
// so focus rings on inputs and dropdowns (coreOverride.scss) show for keyboard users only.
const KEYBOARD_CLASS = "keyboard-nav";
let installed = false;

export const installKeyboardFocusMode = () => {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const root = document.documentElement;
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab") root.classList.add(KEYBOARD_CLASS);
    },
    true
  );
  const onPointer = () => root.classList.remove(KEYBOARD_CLASS);
  document.addEventListener("mousedown", onPointer, true);
  document.addEventListener("touchstart", onPointer, { capture: true, passive: true });
};
