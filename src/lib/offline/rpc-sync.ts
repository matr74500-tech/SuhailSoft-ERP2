import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import {
  getAllowedRpcNames,
  getRpcQueue,
  recordRpcFailure,
  removeRpc,
  rpcShouldAutoRetry,
  setRpcConflict,
  type ConflictInfo,
  type QueuedRpc,
} from "./rpc-queue";
import { uploadProductImage } from "./product-image";

type TableName = keyof Database["public"]["Tables"];

/**
 * Constrói la info del conflicto: el valor local (en la operación) vs el valor del servidor.
 * Devuelve null si el registro no existe o el servidor no es más reciente que la modificación local.
 */
function buildConflictInfo(item: QueuedRpc, server: Record<string, unknown>): ConflictInfo | null {
  const localRaw = item.args["_product"] ?? item.args["_record"];
  const local = (typeof localRaw === "object" && localRaw !== null ? localRaw : {}) as Record<
    string,
    unknown
  >;
  const localBaseMs = (() => {
    const value = local["updated_at"];
    if (typeof value === "string" && value) {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return item.createdAt;
  })();
  const serverUpdatedAt = typeof server["updated_at"] === "string" ? server["updated_at"] : null;
  const serverMs = serverUpdatedAt ? Date.parse(serverUpdatedAt) : Number.NaN;
  if (!Number.isFinite(serverMs) || serverMs <= localBaseMs) return null;
  return { server, local, serverUpdatedAt };
}

type FetchedRow = {
  eq: (
    column: string,
    value: unknown,
  ) => { maybeSingle: () => Promise<{ data: Record<string, unknown> | null }> };
};

/** Products: check `updated_at` before applying `save_product_offline`; reads go through the permission-aware lookup. */
async function fetchProductRow(id: string): Promise<Record<string, unknown> | null> {
  const { data } = await supabase.rpc("visible_products");
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return rows.find((row) => row["id"] === id) ?? null;
}

async function detectProductConflict(item: QueuedRpc): Promise<ConflictInfo | null> {
  const id = item.args["_id"];
  if (typeof id !== "string") return null;
  const data = await fetchProductRow(id);
  if (!data) return null;
  return buildConflictInfo(item, data);
}

/** Configuraciones (categories/warehouses/units/custom_fields): verifica `updated_at` antes de `save_catalog_setting_offline`. */
async function fetchCatalogSetting(
  table: string,
  id: string,
): Promise<Record<string, unknown> | null> {
  const query = supabase
    .from(table as TableName)
    .select("id, updated_at, name") as unknown as FetchedRow;
  const { data } = await query.eq("id", id).maybeSingle();
  return data;
}

async function detectCatalogSettingConflict(item: QueuedRpc): Promise<ConflictInfo | null> {
  const table = item.args["_table"];
  const id = item.args["_id"];
  if (typeof table !== "string" || typeof id !== "string") return null;
  const data = await fetchCatalogSetting(table, id);
  if (!data) return null;
  return buildConflictInfo(item, data);
}

type SyncOptions = { forceIds?: string[]; onlyIds?: string[]; retryIds?: string[] };
let pendingSync: Promise<unknown> = Promise.resolve();

export function syncQueuedRpc(options?: SyncOptions) {
  const run = () => runQueuedRpc(options);
  // Lock across tabs where supported; serialize within the tab on older browsers.
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("suhailsoft-rpc-sync", run);
  }
  const result = pendingSync.then(run);
  pendingSync = result.catch(() => {});
  return result;
}

async function runQueuedRpc(options?: SyncOptions): Promise<{
  synced: number;
  remaining: number;
  errors: string[];
  failures: { id: string; message: string }[];
}> {
  const queue = await getRpcQueue();
  const { data: authData } = await supabase.auth.getSession();
  const allowedRpcNames = await getAllowedRpcNames();
  let synced = 0;
  const errors: string[] = [];
  const failures: { id: string; message: string }[] = [];
  const force = new Set(options?.forceIds ?? []);
  const only = options?.onlyIds ? new Set(options.onlyIds) : null;
  const retry = new Set(options?.retryIds ?? []);
  const fail = async (id: string, message: string) => {
    errors.push(message);
    failures.push({ id, message });
    await recordRpcFailure(id);
  };
  for (const item of queue) {
    if (only && !only.has(item.id)) continue;
    if (item.status === "manual") continue;
    if (item.conflict && !force.has(item.id)) continue;
    if (!force.has(item.id) && !retry.has(item.id) && !rpcShouldAutoRetry(item.attempts)) continue;
    if (!authData.session) {
      errors.push("سجّل الدخول بالحساب نفسه لمزامنة العمليات المحفوظة");
      break;
    }
    if (item.ownerId && item.ownerId !== authData.session.user.id) {
      errors.push("هناك عمليات محفوظة بحساب مستخدم آخر؛ افتح الحساب الذي أنشأها لمزامنتها");
      continue;
    }
    if (!allowedRpcNames.has(item.name)) {
      await fail(item.id, `العملية غير مسموحة للمزامنة: ${item.name}`);
      continue;
    }
    try {
      if (item.name === "upload_product_image_offline") {
        const productId = item.args["_product_id"];
        const operationId = item.args["_operation_id"];
        const dataUrl = item.args["_data_url"];
        if (
          typeof productId !== "string" ||
          typeof operationId !== "string" ||
          typeof dataUrl !== "string"
        ) {
          await fail(item.id, "بيانات صورة الصنف المحفوظة غير صالحة");
          continue;
        }
        const imageUrl = await uploadProductImage(
          authData.session.user.id,
          productId,
          operationId,
          dataUrl,
        );
        const { error } = await supabase
          .from("products")
          .update({ image_url: imageUrl })
          .eq("id", productId);
        if (error) {
          await fail(item.id, `رفع صورة الصنف: ${error.message}`);
          continue;
        }
        await removeRpc(item.id);
        synced++;
        continue;
      }
      // عند التحديثات على المنتجات/الأسعار والإعدادات: أوقف عندما يكون الخادم أحدث من التعديل المحلي
      if (
        !force.has(item.id) &&
        (item.name === "save_product_offline" || item.name === "save_catalog_setting_offline")
      ) {
        const conflict =
          item.name === "save_product_offline"
            ? await detectProductConflict(item)
            : await detectCatalogSettingConflict(item);
        if (conflict) {
          await setRpcConflict(item.id, conflict);
          continue;
        }
      }
      const rpc = supabase.rpc as unknown as (
        name: string,
        args: Record<string, unknown>,
      ) => Promise<{ error: { message: string } | null }>;
      const { error } = await rpc(item.name, item.args);
      if (error) {
        await fail(item.id, `${item.name}: ${error.message}`);
        continue;
      }
      await removeRpc(item.id);
      synced++;
    } catch (error) {
      await fail(
        item.id,
        `${item.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    synced,
    remaining: (await getRpcQueue()).length,
    errors,
    failures,
  };
}
