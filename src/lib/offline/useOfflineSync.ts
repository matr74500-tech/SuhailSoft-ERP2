import { useCallback, useEffect, useRef, useState } from "react";
import { syncPending } from "./sync";
import { getQueue } from "./store";
import { getRpcQueue, rpcBackoffDelayMs, rpcShouldAutoRetry, type QueuedRpc } from "./rpc-queue";
import { syncQueuedRpc } from "./rpc-sync";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useAuth } from "@/lib/use-auth";

export function useOfflineSync() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [online, setOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncError, setSyncError] = useState("");
  const [conflicts, setConflicts] = useState<QueuedRpc[]>([]);
  const [manuals, setManuals] = useState<QueuedRpc[]>([]);
  // منع تكرار تنبيهات العمليات الفاشلة: مفتاح = رقم العملية (rpc:<id>) أو رسالة الطابور الرئيسي (main:<msg>)
  const toastedFailures = useRef(new Set<string>());
  const lastAttemptedAt = useRef(new Map<string, number>());

  const update = useCallback(async () => {
    setOnline(navigator.onLine);
    let queue: QueuedRpc[] = [];
    let legacyCount = 0;
    try {
      queue = userId ? (await getRpcQueue()).filter((item) => item.ownerId === userId) : [];
      legacyCount = getQueue().length;
    } catch (error) {
      // A corrupted local queue must never break the app shell.
      console.error("offline queue unreadable", error);
    }
    setPendingCount(legacyCount + queue.length);
    setConflicts(queue.filter((item) => item.conflict));
    setManuals(queue.filter((item) => item.status === "manual"));
  }, [userId]);

  function showErrorOnce(key: string, message: string) {
    if (toastedFailures.current.has(key)) return;
    toastedFailures.current.add(key);
    toast.error(message);
  }

  function clearFailures(remainingIds: string[]) {
    const ids = new Set(remainingIds);
    for (const key of [...toastedFailures.current]) {
      if (key.startsWith("rpc:") && !ids.has(key.slice("rpc:".length)))
        toastedFailures.current.delete(key);
    }
  }

  useEffect(() => {
    void update();
    const handleOnline = async () => {
      await update();
      const { data: authData } = await supabase.auth.getSession();
      if (!authData.session) return;
      const res = await syncPending();
      const rpcRes = await syncQueuedRpc();
      if ("errors" in res && res.errors.length > 0) {
        showErrorOnce(
          `main:${res.errors[0]}`,
          `تمت مزامنة ${res.synced} من البيانات المعلقة؛ بقي ${res.remaining}. ${res.errors[0]}`,
        );
      }
      rpcRes.failures.forEach(({ id, message }) =>
        showErrorOnce(`rpc:${id}`, `تعذرت مزامنة بعض العمليات: ${message}`),
      );
      clearFailures((await getRpcQueue()).map((item) => item.id));
      setSyncError(rpcRes.errors[0] ?? ("errors" in res ? (res.errors[0] ?? "") : ""));
      await update();
    };
    window.addEventListener("offline", update);
    window.addEventListener("online", handleOnline);
    // شيك كل 10 ثواني لو فيه بيانات معلقة — مع تراجع تدريجي للعمليات المتأخرة
    const t = setInterval(async () => {
      if (!navigator.onLine) return;
      const { data: authData } = await supabase.auth.getSession();
      if (!authData.session) return;
      const queue = getQueue();
      const rpcQueue = (await getRpcQueue()).filter(
        (item) => item.ownerId === authData.session?.user.id,
      );
      if (queue.length === 0 && rpcQueue.length === 0) return;
      const now = Date.now();
      // توقف المحاولة التلقائية بعد الحد الأقصى من الفشل، وانتظر backoff تدريجي بناءً على attempts
      const dueRpc = rpcQueue.filter((item) => {
        if (item.conflict || item.status === "manual" || !rpcShouldAutoRetry(item.attempts))
          return false;
        const last = lastAttemptedAt.current.get(item.id) ?? item.createdAt;
        return now - last >= rpcBackoffDelayMs(item.attempts);
      });
      for (const item of dueRpc) lastAttemptedAt.current.set(item.id, now);
      const rpcRes =
        dueRpc.length > 0
          ? await syncQueuedRpc({ onlyIds: dueRpc.map((item) => item.id) })
          : { remaining: rpcQueue.length, errors: [], failures: [] };
      rpcRes.failures.forEach(({ id, message }) =>
        showErrorOnce(`rpc:${id}`, `تعذرت مزامنة بعض العمليات: ${message}`),
      );
      const remainingIds = (await getRpcQueue()).map((item) => item.id);
      clearFailures(remainingIds);
      if (remainingIds.length === 0) lastAttemptedAt.current.clear();
      else {
        const pendingIds = new Set(remainingIds);
        for (const id of lastAttemptedAt.current.keys()) {
          if (!pendingIds.has(id)) lastAttemptedAt.current.delete(id);
        }
      }
      let mainError = "";
      if (queue.length > 0) {
        const res = await syncPending();
        if ("errors" in res && res.errors.length > 0) {
          showErrorOnce(
            `main:${res.errors[0]}`,
            `تعذرت مزامنة بعض البيانات المعلقة: ${res.errors[0]}`,
          );
          mainError = res.errors[0] ?? "";
        }
      }
      if (dueRpc.length > 0 || queue.length > 0) {
        setSyncError(
          (previous) => rpcRes.errors[0] ?? (mainError || (dueRpc.length ? "" : previous)),
        );
      }
      await update();
    }, 10000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", update);
      clearInterval(t);
    };
  }, [update]);

  return { online, pendingCount, syncError, conflicts, manuals, update };
}
