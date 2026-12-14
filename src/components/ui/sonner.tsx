import { Toaster as Sonner, toast } from "sonner";
import { useIsMobile } from "@/hooks/use-mobile";
import { ToastReader } from "@/components/ui/toast-reader";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/* Phone toasts (below 768 px, the same query useIsMobile reads): a slim
   one-line pill at the very top that gets out of the way fast. Look lives in
   index.css (`.fos-toast-slim`, beside the other toast rules).
   Lifetimes on the phone:
   - success / info / plain: 2 s (the Toaster default below)
   - error / warning: stay until the x (closeButton) is tapped or swiped up
   - any toast with an action button: 5 s
   A duration the caller passes explicitly always wins (e.g. the pin-limit
   error's 6 s, the brain-dump 15 s notices). Desktop is untouched: these
   defaults apply only while the phone query matches at the moment the toast
   is created.
   About 200 call sites import `toast` straight from "sonner"; sonner exports
   one shared object, so its type methods are wrapped here once, at import. */
const PHONE_QUERY = "(max-width: 767px)";
const PHONE_DEFAULT_MS = 2000;
const PHONE_ACTION_MS = 5000;

const isPhone = () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;

type Data = Parameters<typeof toast.success>[1];

function phoneDefaults(kind: string, data: Data): Data {
  if (!isPhone()) return data;
  const sticky = kind === "error" || kind === "warning";
  const hasAction = !!(data && (data as { action?: unknown }).action);
  const extra: Record<string, unknown> = {};
  if (hasAction) extra.duration = PHONE_ACTION_MS;
  else if (sticky) extra.duration = Infinity;
  if (sticky) extra.closeButton = true;
  return { ...extra, ...(data || {}) } as Data;
}

const WRAPPED = "__fosPhoneWrapped";
if (!(toast as unknown as Record<string, unknown>)[WRAPPED]) {
  for (const kind of ["success", "info", "warning", "error", "message", "loading"] as const) {
    const orig = toast[kind] as (m: unknown, d?: Data) => string | number;
    (toast as unknown as Record<string, unknown>)[kind] = (message: unknown, data?: Data) =>
      orig(message, phoneDefaults(kind, data));
  }
  (toast as unknown as Record<string, unknown>)[WRAPPED] = true;
}

const Toaster = ({ ...props }: ToasterProps) => {
  const isMobile = useIsMobile();

  return (
    <>
    <Sonner
      theme="light"
      className={isMobile ? "toaster group fos-toast-slim" : "toaster group"}
      position={isMobile ? "top-center" : "bottom-right"}
      visibleToasts={isMobile ? 2 : undefined}
      swipeDirections={isMobile ? ["top"] : undefined}
      duration={isMobile ? PHONE_DEFAULT_MS : undefined}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
    {/* Phone only in effect: tap a cut-off pill to read the whole message
        (toast-reader.tsx). One persistent element, closed by default. */}
    <ToastReader />
    </>
  );
};

export { Toaster, toast };
