import { useEffect, useRef, useState } from "react";
import { ScanLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function BarcodeScanner({ onDetected }: { onDetected: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(`scanner-${Math.random().toString(36).slice(2)}`);
  const onDetectedRef = useRef(onDetected);
  const cameraQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let detected = false;
    let scanner: import("html5-qrcode").Html5Qrcode | null = null;
    setError(null);

    // Serialize startup and shutdown so a pending permission request cannot leave
    // the camera running or collide with a newly opened scanner.
    cameraQueueRef.current = cameraQueueRef.current.then(async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        scanner = new Html5Qrcode(idRef.current);
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 10,
            qrbox: (width, height) => ({
              width: Math.floor(width * 0.8),
              height: Math.floor(height * 0.5),
            }),
          },
          (text) => {
            const code = text.trim();
            if (cancelled || detected || !code) return;
            detected = true;
            onDetectedRef.current(code);
            setOpen(false);
          },
          () => {},
        );
      } catch (e) {
        if (cancelled) return;
        const name = e instanceof Error ? e.name : "";
        const message = e instanceof Error ? e.message : String(e);
        const denied =
          name === "NotAllowedError" || /NotAllowedError|denied|Permission/i.test(message);
        setError(
          denied
            ? "تم رفض إذن الكاميرا. الرجاء السماح بالوصول للكاميرا من إعدادات المتصفح ثم إعادة المحاولة."
            : "تعذر تشغيل الكاميرا. تأكد من توفرها والسماح باستخدامها وفتح الموقع عبر اتصال آمن (HTTPS).",
        );
      }
    });

    return () => {
      cancelled = true;
      cameraQueueRef.current = cameraQueueRef.current
        .then(async () => {
          if (!scanner) return;
          try {
            if (scanner.isScanning) await scanner.stop();
          } finally {
            try {
              scanner.clear();
            } catch {
              // The scanner may have failed before it started.
            }
          }
        })
        .catch(() => {
          // A failed shutdown should not prevent a later scan attempt.
        });
    };
  }, [open]);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        onClick={() => setOpen(true)}
        aria-label="مسح الباركود"
      >
        <ScanLine className="size-5" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>وجّه الكاميرا نحو الباركود</DialogTitle>
          </DialogHeader>
          <div id={idRef.current} className="overflow-hidden rounded-lg bg-muted min-h-64" />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button variant="outline" onClick={() => setOpen(false)}>
            <X className="size-4" /> إغلاق
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
