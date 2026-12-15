import { readDeviceTokenHeader, verifyDeviceToken } from "../auth/device-token";
import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestError } from "../http";

export type PlayerDeviceAuth = { deviceId: string; storeId: string };

const LAST_SEEN_WRITE_THROTTLE_MS = 30_000;

export async function touchDeviceLastSeenIfStale(
  env: CloudEnv,
  deviceId: string,
  lastSeenAt: string | null,
  now = new Date(),
): Promise<void> {
  if (lastSeenAt) {
    const then = new Date(lastSeenAt).getTime();
    if (!Number.isNaN(then) && now.getTime() - then < LAST_SEEN_WRITE_THROTTLE_MS) return;
  }
  const nowIso = now.toISOString();
  await run(env.DB, `UPDATE devices SET last_seen_at = ?, updated_at = ? WHERE id = ?`, nowIso, nowIso, deviceId);
}

export async function requirePlayerDevice(request: Request, env: CloudEnv): Promise<Response | PlayerDeviceAuth> {
  const token = readDeviceTokenHeader(request);
  const payload = token ? await verifyDeviceToken(env, token) : null;
  if (!payload) return nestError("기기 인증이 필요해요", 401);
  const device = await first<{ store_id: string; last_seen_at: string | null }>(
    env.DB,
    `SELECT store_id, last_seen_at FROM devices WHERE id = ?`,
    payload.deviceId,
  );
  if (!device) return nestError("기기 인증이 필요해요", 401);
  await touchDeviceLastSeenIfStale(env, payload.deviceId, device.last_seen_at);
  return { deviceId: payload.deviceId, storeId: device.store_id };
}

export async function storeAssignedPublishedProgramId(env: CloudEnv, storeId: string): Promise<string | null> {
  const store = await first<{ program_id: string | null }>(env.DB, `SELECT program_id FROM stores WHERE id = ?`, storeId);
  if (!store?.program_id) return null;
  const program = await first<{ published_version: number | null }>(
    env.DB,
    `SELECT published_version FROM programs WHERE id = ?`,
    store.program_id,
  );
  if (!program || program.published_version == null) return null;
  return store.program_id;
}

export type PlayerProgramRow = { id: string; name: string; published_version: number; updated_at: string };

/**
 * 이 지점의 TV 에 보여 줄 게시 프로그램 목록.
 * - store_programs 행이 하나라도 있으면(숨김 포함): 노출(is_visible=1) 중 게시된 프로그램만, sort_order 오름차순(같으면 이름 오름차순).
 *   행이 모두 숨김이면 빈 목록(예전 방식으로 돌아가지 않음).
 * - store_programs 행이 하나도 없을 때만 예전 방식: stores.program_id 의 게시 프로그램 1개, 없으면 빈 목록.
 */
export async function storeExposedPublishedPrograms(env: CloudEnv, storeId: string): Promise<PlayerProgramRow[]> {
  const count = await first<{ n: number }>(
    env.DB,
    `SELECT COUNT(*) AS n FROM store_programs WHERE store_id = ?`,
    storeId,
  );
  if ((count?.n ?? 0) > 0) {
    return query<PlayerProgramRow>(
      env.DB,
      `SELECT p.id, p.name, p.published_version, p.updated_at
         FROM store_programs sp
         INNER JOIN programs p ON p.id = sp.program_id
        WHERE sp.store_id = ? AND sp.is_visible = 1 AND p.published_version IS NOT NULL
        ORDER BY sp.sort_order ASC, p.name ASC`,
      storeId,
    );
  }
  const assignedId = await storeAssignedPublishedProgramId(env, storeId);
  if (!assignedId) return [];
  const prog = await first<PlayerProgramRow>(
    env.DB,
    `SELECT id, name, published_version, updated_at FROM programs WHERE id = ? AND published_version IS NOT NULL`,
    assignedId,
  );
  return prog ? [prog] : [];
}

export async function playerProgramListEntry(
  env: CloudEnv,
  prog: { id: string; name: string; published_version: number; updated_at: string },
) {
  const version = await first<{ published_at: string }>(
    env.DB,
    `SELECT published_at FROM program_versions WHERE program_id = ? AND version = ?`,
    prog.id,
    prog.published_version,
  );
  return {
    id: prog.id,
    name: prog.name,
    publishedVersion: prog.published_version,
    publishedAt: version?.published_at ?? prog.updated_at,
  };
}

export async function handlePlayerProgramsList(request: Request, env: CloudEnv): Promise<Response> {
  const auth = await requirePlayerDevice(request, env);
  if (auth instanceof Response) return auth;
  const programs = await storeExposedPublishedPrograms(env, auth.storeId);
  const items = [];
  for (const prog of programs) items.push(await playerProgramListEntry(env, prog));
  return json({ items });
}