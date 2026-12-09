import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ScanLine } from "lucide-react";
import { Button, Spinner } from "./ui";

const PERMISSION_MESSAGE =
  "Camera access is blocked. Allow camera access for RHS Music & Arts in Settings, then try again or enter the code instead.";

/**
 * The iOS camera path. ML Kit owns the camera preview and its cancel/torch
 * controls, so the WebView never has to render a getUserMedia stream. The page
 * keeps the same `onDecode` contract as the web scanner, which means check-in
 * submission does not know which camera implementation produced the code.
 *
 * `BarcodeScanner.scan()` is a full-screen native presentation and cannot be
 * opened twice: the second call throws. A ref — not the `opening` state — is
 * what stops a double tap in the same frame from reaching the plugin, because
 * React has not repainted between the two taps yet.
 */
export function NativeQrScanner({
  active,
  onDecode,
  onError,
  onReady,
}: {
  active: boolean;
  onDecode: (text: string) => void;
  onError?: (message: string) => void;
  onReady?: () => void;
}) {
  const [support, setSupport] = useState<"checking" | "available" | "unavailable">("checking");
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void import("@capacitor-mlkit/barcode-scanning")
      .then(({ BarcodeScanner }) => BarcodeScanner.isSupported())
      .then(({ supported }) => {
        if (!cancelled) setSupport(supported ? "available" : "unavailable");
      })
      .catch(() => {
        if (!cancelled) setSupport("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  async function openScanner() {
    if (!active || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try {
      const { BarcodeScanner, BarcodeFormat } = await import(
        "@capacitor-mlkit/barcode-scanning"
      );

      // Ask first, explicitly. `scan()` on iOS can fail with an opaque error
      // when the camera permission was never requested at all, which reads to
      // a student as "the camera is broken". A shell whose plugin predates
      // `requestPermissions` must not lose the camera it used to have: the
      // refusal is only trusted when the call itself answers.
      let allowed = true;
      try {
        const permission = await BarcodeScanner.requestPermissions();
        allowed = permission.camera === "granted";
      } catch {
        allowed = true;
      }
      if (!allowed) {
        onError?.(PERMISSION_MESSAGE);
        return;
      }

      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.QrCode],
        autoZoom: true,
      });
      // The scanner opened: whatever stopped the last attempt is over.
      if (active) onReady?.();
      const barcode = barcodes.find((item) => item.rawValue || item.displayValue);
      const text = barcode?.rawValue ?? barcode?.displayValue;
      // A scan that finished after the form started submitting is discarded:
      // the submission in flight is already recording the same attendance.
      if (text && active) onDecode(text);
    } catch (error) {
      // The native cancel button rejects with "scan canceled." — that is not a
      // failure and must not leave an error alert over the check-in form.
      if (error instanceof Error && /scan canceled/i.test(error.message)) return;
      onError?.(PERMISSION_MESSAGE);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }

  return (
    <div className="relative mx-auto flex aspect-square w-full max-w-sm flex-col items-center justify-center gap-3 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--cue-border)] bg-[#111713] px-6 text-center text-sm text-white">
      {support === "checking" ? (
        <>
          <Spinner className="text-white" />
          <p role="status">Checking the camera…</p>
        </>
      ) : support === "unavailable" ? (
        <>
          <CameraOff aria-hidden="true" className="h-8 w-8 text-white/70" />
          <p className="font-semibold">Camera scanning isn’t available on this device.</p>
          <p className="text-white/70">Enter the check-in code instead.</p>
        </>
      ) : (
        <>
          <Camera aria-hidden="true" className="h-8 w-8 text-white/80" />
          <p className="font-semibold">Use the camera to scan the code</p>
          <p className="text-white/70">
            Opens a full-screen scanner. Come back here if you cancel.
          </p>
          <Button
            type="button"
            onClick={() => void openScanner()}
            loading={opening}
            disabled={!active}
            icon={<ScanLine className="h-4 w-4" />}
          >
            Open camera scanner
          </Button>
        </>
      )}
    </div>
  );
}
