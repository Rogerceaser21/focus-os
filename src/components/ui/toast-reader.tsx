import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/* Phone message reader (task "Phone: tap a cut-off message pill to read the
   whole message"). Below 768 px a message is a slim one-line pill
   (`.fos-toast-slim`, see sonner.tsx): long text ends in an ellipsis and the
   description is hidden. Tapping such a pill opens the WHOLE message (title +
   description) in a calm panel in the middle of the screen; a tap anywhere
   closes it.

   Rules (keep them):
   - Only a pill whose title is cut off (scrollWidth > clientWidth at tap time)
     or that carries a description opens the panel. A short message does
     nothing on tap.
   - A tap on a button inside the pill (action such as Undo, the x close
     button, cancel) does its own job and never opens the panel.
   - The click must land on the same pill that was pressed, and the pointer
     must not have travelled (a swipe up dismisses the pill, it never opens).
   - The text is COPIED into the panel when it opens, so the pill may time
     out and leave while the message is being read.
   - The panel is ONE persistent plain element (portal); open/closed is a
     data-state attribute and CSS transitions do the motion (no layer birth
     or death while animating: the iOS white-flash law). Never a forceMount
     modal Radix layer, and no body scroll lock (nothing can get stuck).
   - Desktop toasts never carry `.fos-toast-slim`, so this never opens there. */

const PHONE_QUERY = "(max-width: 767px)";
/** A press that travels further than this is a swipe or a drag, not a tap. */
const TAP_SLOP_PX = 10;
const SLIM_TOAST = "[data-sonner-toaster].fos-toast-slim [data-sonner-toast]";
const OWN_CONTROLS =
  "button, a, input, label, [role='button'], [data-button], [data-close-button], [data-cancel]";

type Message = { title: string; description: string };
type Press = { toast: Element; x: number; y: number };

const toastOf = (t: EventTarget | null): Element | null =>
  t instanceof Element ? t.closest(SLIM_TOAST) : null;

export function ToastReader() {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<Message>({ title: "", description: "" });
  // Written only in event handlers (never during render).
  const press = useRef<Press | null>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const toast = toastOf(e.target);
      press.current = toast ? { toast, x: e.clientX, y: e.clientY } : null;
    };
    const onClick = (e: MouseEvent) => {
      const p = press.current;
      press.current = null;
      const target = e.target instanceof Element ? e.target : null;
      const toast = toastOf(target);
      if (!target || !toast || !p || p.toast !== toast) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > TAP_SLOP_PX) return;
      if (!window.matchMedia(PHONE_QUERY).matches) return;
      if (target.closest(OWN_CONTROLS)) return;
      if (toast.getAttribute("data-removed") === "true" || toast.getAttribute("data-swipe-out") === "true") return;
      const titleEl = toast.querySelector<HTMLElement>("[data-title]");
      const title = (titleEl?.textContent ?? "").trim();
      const description = (toast.querySelector("[data-description]")?.textContent ?? "").trim();
      const cutOff = !!titleEl && titleEl.scrollWidth > titleEl.clientWidth + 1;
      if (!cutOff && !description) return;
      setMsg({ title, description });
      setOpen(true);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fos-toast-reader"
      data-testid="toast-reader"
      data-state={open ? "open" : "closed"}
      /* No role="dialog": the house `.liquid-glass [role='dialog']` material
         (frost 28px, popover fill) would paint this whole full-screen catcher
         white. The text is a plain read-out; closed it is hidden from AT. */
      aria-hidden={open ? undefined : true}
      onClick={() => setOpen(false)}
    >
      <div className="fos-toast-reader-card" data-testid="toast-reader-card">
        {msg.title ? (
          <p className="fos-toast-reader-title" data-testid="toast-reader-title">
            {msg.title}
          </p>
        ) : null}
        {msg.description ? (
          <p className="fos-toast-reader-description" data-testid="toast-reader-description">
            {msg.description}
          </p>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
