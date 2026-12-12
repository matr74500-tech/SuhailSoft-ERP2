import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, RefreshCw, Trash2, Clock } from "lucide-react";
import {
  getRpcQueue,
  removeRpc,
  rpcBackoffDelayMs,
  rpcShouldAutoRetry,
  type QueuedRpc,
} from "@/lib/offline/rpc-queue";
import { toast } from "sonner";
import { syncQueuedRpc } from "@/lib/offline/rpc-sync";
import { useAuth } from "@/lib/use-auth";

export function OfflineQueue() {
  const [queue, setQueue] = useState<QueuedRpc[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);
  const { session } = useAuth();

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const items = await getRpcQueue();
        if (active) setQueue(items);
      } catch {
        if (active) setQueue([]);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    const interval = setInterval(load, 10000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const refreshQueue = async () => {
    try {
      const items = await getRpcQueue();
      setQueue(items);
    } catch {
      // ignore
    }
  };

  const retry = async (item: QueuedRpc) => {
    if (!navigator.onLine) {
      toast.error("اتصل بالإنترنت لإعادة المزامنة");
      return;
    }
    setRetrying(item.id);
    try {
      const result = await syncQueuedRpc({ onlyIds: [item.id], retryIds: [item.id] });
      if (result.errors[0]) toast.error(result.errors[0]);
      else if (result.synced === 1) toast.success("تمت مزامنة العملية");
      await refreshQueue();
    } catch {
      toast.error("تعذرت إعادة المزامنة");
    } finally {
      setRetrying(null);
    }
  };

  const remove = async (id: string) => {
    await removeRpc(id);
    toast.success("تم حذف العملية من الطابور");
    await refreshQueue();
  };

  const ownQueue = session ? queue.filter((item) => item.ownerId === session.user.id) : [];
  if (loading || ownQueue.length === 0) return null;

  return (
    <div className="w-full mb-4">
      <div className="bg-warning-soft border border-border rounded-lg p-4 animate-in fade-in slide-in-from-right-2 duration-300">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-warning-foreground" />
            <span className="font-semibold text-sm">عمليات معلّقة</span>
          </div>
          <Badge variant="destructive" className="text-xs">
            {ownQueue.length}
          </Badge>
        </div>
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {ownQueue.map((item) => {
            const canRetry = rpcShouldAutoRetry(item.attempts ?? 0);
            const backoff = rpcBackoffDelayMs(item.attempts ?? 0);
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 p-2 rounded border bg-card text-xs"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1">
                    <AlertTriangle className="size-3 text-warning-foreground" />
                    <span className="font-medium truncate">{item.name}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground truncate">
                    محاولات: {item.attempts ?? 0} ·
                    {canRetry
                      ? `إعادة المحاولة خلال ${Math.round(backoff / 1000)}s`
                      : "توقفت المحاولة التلقائية"}
                  </div>
                  {item.conflict && (
                    <div className="text-[10px] text-destructive font-medium mt-0.5">
                      تحذير: تعارض مع البيانات على الخادم
                    </div>
                  )}
                </div>
                <div className="flex gap-1">
                  {!item.conflict && item.status !== "manual" && (
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => retry(item)}
                      disabled={retrying !== null}
                      aria-label="إعادة مزامنة العملية"
                      className="h-7 w-7 p-0"
                      title="إعادة المحاولة"
                    >
                      <RefreshCw className="size-3.5" />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="destructive"
                    onClick={() => remove(item.id)}
                    disabled={retrying !== null}
                    aria-label="حذف العملية من الطابور"
                    className="h-7 w-7 p-0"
                    title="حذف العملية"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-3 pt-2 border-t">
          <Button size="sm" variant="outline" onClick={refreshQueue} className="w-full">
            تحديث الطابور
          </Button>
        </div>
      </div>
    </div>
  );
}
