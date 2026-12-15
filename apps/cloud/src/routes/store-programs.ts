import { assertHq } from "../auth/assert-hq";
import { resolveAuth } from "../auth/session";
import { first, query } from "../db";
import type { CloudEnv } from "../env";
import { json, nestError } from "../http";

/**
 * 지점별 프로그램 노출 (store_programs).
 *
 * 응답 항목 정렬:
 *  1) 이 지점에 설정된(store_programs 행이 있는) 게시 프로그램을 sort_order 오름차순, 같으면 이름 오름차순
 *  2) 설정되지 않은 게시 프로그램을 이름 오름차순 (sortOrder 는 null)
 *
 * 호환: 현재 플레이어는 stores.program_id 를 읽는다. PUT 뒤 stores.program_id 를
 * "노출(is_visible=1) 중 sort_order 가 가장 작은 프로그램"(같으면 이름 순)으로 맞추고, 없으면 NULL 로 둔다.
 */

const SORT_ORDER_MAX = 100000;

type StoreRow = { id: string; program_id: string | null };

type PublishedRow = { id: string; name: string; published_version: number };

type StoreProgramRow = { program_id: string; sort_order: number; is_visible: number };

type Item = {
  programId: string;
  name: string;
  publishedVersion: number;
  isVisible: boolean;
  sortOrder: number | null;
  /** 이 지점에 설정되어 있고 노출 중인지 (행이 있고 is_visible=1) */
  exposed: boolean;
};

type PutItem = { programId: string; isVisible: boolean; sortOrder: number };

async function requireHq(request: Request, env: CloudEnv) {
  const user = await resolveAuth(request, env.SESSION_SECRET);
  if (!user) return { error: nestError("로그인이 필요해요", 401) };
  const forbidden = assertHq(user);
  if (forbidden) return { error: forbidden };
  return { user };
}

async function listStorePrograms(env: CloudEnv, storeId: string) {
  const published = await query<PublishedRow>(
    env.DB,
    `SELECT id, name, published_version FROM programs WHERE published_version IS NOT NULL ORDER BY name ASC`,
  );
  const rows = await query<StoreProgramRow>(
    env.DB,
    `SELECT program_id, sort_order, is_visible FROM store_programs WHERE store_id = ?`,
    storeId,
  );
  const byProgram = new Map(rows.map((r) => [r.program_id, r]));
  const configured: Item[] = [];
  const rest: Item[] = [];
  for (const p of published) {
    const row = byProgram.get(p.id);
    if (row) {
      configured.push({
        programId: p.id,
        name: p.name,
        publishedVersion: p.published_version,
        isVisible: !!row.is_visible,
        sortOrder: row.sort_order,
        exposed: !!row.is_visible,
      });
    } else {
      rest.push({
        programId: p.id,
        name: p.name,
        publishedVersion: p.published_version,
        isVisible: false,
        sortOrder: null,
        exposed: false,
      });
    }
  }
  configured.sort((a, b) => (a.sortOrder! - b.sortOrder!) || a.name.localeCompare(b.name));
  rest.sort((a, b) => a.name.localeCompare(b.name));
  const store = await first<StoreRow>(env.DB, `SELECT id, program_id FROM stores WHERE id = ?`, storeId);
  return { storeId, programId: store?.program_id ?? null, items: [...configured, ...rest] };
}

export async function handleStoreProgramsGet(request: Request, env: CloudEnv, storeId: string): Promise<Response> {
  const auth = await requireHq(request, env);
  if (auth.error) return auth.error;
  const store = await first<StoreRow>(env.DB, `SELECT id, program_id FROM stores WHERE id = ?`, storeId);
  if (!store) return nestError("지점을 찾을 수 없어요", 404);
  return json(await listStorePrograms(env, storeId));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** 호환용 stores.program_id: 노출 중 첫 번째(sort_order, 이름 순). 없으면 NULL. */
export function pickCompatProgramId(items: PutItem[], nameOf: (id: string) => string): string | null {
  const visible = items.filter((i) => i.isVisible);
  visible.sort((a, b) => a.sortOrder - b.sortOrder || nameOf(a.programId).localeCompare(nameOf(b.programId)));
  return visible[0]?.programId ?? null;
}

export async function handleStoreProgramsPut(request: Request, env: CloudEnv, storeId: string): Promise<Response> {
  const auth = await requireHq(request, env);
  if (auth.error) return auth.error;
  const store = await first<StoreRow>(env.DB, `SELECT id, program_id FROM stores WHERE id = ?`, storeId);
  if (!store) return nestError("지점을 찾을 수 없어요", 404);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return nestError("요청 형식이 올바르지 않아요", 400);
  }
  if (!isRecord(body) || !Array.isArray(body.items)) return nestError("items 배열이 필요해요", 400);

  const items: PutItem[] = [];
  const seen = new Set<string>();
  for (const raw of body.items) {
    if (!isRecord(raw)) return nestError("items 항목 형식이 올바르지 않아요", 400);
    const programId = typeof raw.programId === "string" ? raw.programId.trim() : "";
    if (!programId) return nestError("programId 가 필요해요", 400);
    if (seen.has(programId)) return nestError("같은 프로그램이 중복되어 있어요", 400);
    seen.add(programId);
    if (typeof raw.isVisible !== "boolean") return nestError("isVisible 은 true/false 여야 해요", 400);
    const sortOrder = raw.sortOrder;
    if (typeof sortOrder !== "number" || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > SORT_ORDER_MAX) {
      return nestError(`sortOrder 는 0 이상 ${SORT_ORDER_MAX} 이하의 정수여야 해요`, 400);
    }
    items.push({ programId, isVisible: raw.isVisible, sortOrder });
  }

  const names = new Map<string, string>();
  if (items.length) {
    const ids = items.map((i) => i.programId);
    const found = await query<{ id: string; name: string; published_version: number | null }>(
      env.DB,
      `SELECT id, name, published_version FROM programs WHERE id IN (${ids.map(() => "?").join(",")})`,
      ...ids,
    );
    for (const p of found) names.set(p.id, p.name);
    const publishedIds = new Set(found.filter((p) => p.published_version != null).map((p) => p.id));
    const bad = ids.filter((id) => !publishedIds.has(id));
    if (bad.length) return nestError("게시된 프로그램만 지점에 설정할 수 있어요", 400);
  }

  const now = new Date().toISOString();
  const compatProgramId = pickCompatProgramId(items, (id) => names.get(id) ?? id);
  // D1 batch 는 하나의 트랜잭션으로 실행된다.
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM store_programs WHERE store_id = ?`).bind(storeId),
    ...items.map((i) =>
      env.DB.prepare(
        `INSERT INTO store_programs (store_id, program_id, sort_order, is_visible, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(storeId, i.programId, i.sortOrder, i.isVisible ? 1 : 0, now, now),
    ),
    env.DB.prepare(`UPDATE stores SET program_id = ?, updated_at = ? WHERE id = ?`).bind(compatProgramId, now, storeId),
  ]);

  return json(await listStorePrograms(env, storeId));
}
