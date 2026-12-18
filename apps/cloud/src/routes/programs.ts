import {
  collectMissingHtmlProgramScreens,
  collectMissingPublishSlotVideos,
  collectMissingPublishVideos,
  missingPublishSlotVideosMessage,
  expand,
  missingPublishScreensMessage,
  missingPublishVideosMessage,
  presentProgram,
  programDeleteBlockedMessage,
  type Program as SharedProgram,
  type PublishedSnapshot,
  type SkinPublishMeta,
  validateHtmlProgramSteps,
  validateProgram,
} from "@mvn/shared";
import { first, parseJsonColumn, query, run, stringifyJsonColumn, updateWithRev } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import { programSaveMissingRevResponse } from "../programs-rev-guard";
import {
  asDraft,
  currentHtmlScreenVersions,
  freezeHtmlSkinScreens,
  freezeVideos,
  getPublishedSnapshot,
  loadProgram,
  loadProgramScreens,
  mergeDraftBody,
  skinMetaForDraft,
  toPresentProgramRow,
  type ProgramDbRow,
  screenRowToPublishRef,
} from "../programs-helpers";
import { findSkinByIdOrSlug } from "../skins-helpers";
import { resolveCloudSkinAudio } from "../audio-publish";

async function skinMetaMapForPrograms(db: D1Database, rows: ProgramDbRow[]): Promise<Map<string, SkinPublishMeta>> {
  const skinSlugs = [
    ...new Set(
      rows
        .map((r) => parseJsonColumn<{ skin?: { id?: string } }>(r.draft, {}).skin?.id)
        .filter(Boolean) as string[],
    ),
  ];
  const map = new Map<string, SkinPublishMeta>();
  for (const slug of skinSlugs) {
    const skinRow = await findSkinByIdOrSlug(db, slug);
    if (!skinRow) continue;
    const screenVersions = skinRow.kind === "html" ? await currentHtmlScreenVersions(db, skinRow.id) : null;
    map.set(slug, {
      tokens: parseJsonColumn<Record<string, unknown>>(skinRow.tokens, {}),
      kind: skinRow.kind,
      screenVersions,
    });
  }
  return map;
}

async function publishedSnapshotMap(db: D1Database, rows: ProgramDbRow[]) {
  const withPublished = rows.filter((r) => r.published_version != null);
  if (!withPublished.length) return new Map<string, { items: unknown; skin: unknown }>();
  const versions = await query<{ program_id: string; snapshot: string }>(
    db,
    `SELECT program_id, snapshot FROM program_versions WHERE ${withPublished.map(() => "(program_id = ? AND version = ?)").join(" OR ")}`,
    ...withPublished.flatMap((p) => [p.id, p.published_version!]),
  );
  const map = new Map<string, { items: unknown; skin: unknown }>();
  for (const v of versions) {
    const snap = parseJsonColumn<{ items: unknown; skin: { options: unknown } }>(v.snapshot, { items: [], skin: { options: {} } });
    map.set(v.program_id, { items: snap.items, skin: snap.skin });
  }
  return map;
}

function withProgramRev<T extends object>(presented: T, row: ProgramDbRow | null | undefined) {
  return row ? { ...presented, rev: row.rev } : presented;
}

export async function handleProgramsList(_request: Request, env: CloudEnv): Promise<Response> {
  const rows = await query<ProgramDbRow>(env.DB, `SELECT * FROM programs ORDER BY updated_at DESC`);
  const snapshotMap = await publishedSnapshotMap(env.DB, rows);
  const skinMetaMap = await skinMetaMapForPrograms(env.DB, rows);
  const items = rows.map((r) => {
    const skinSlug = parseJsonColumn<{ skin?: { id?: string } }>(r.draft, {}).skin?.id;
    const skinMeta = skinSlug ? skinMetaMap.get(skinSlug) ?? null : null;
    return presentProgram(toPresentProgramRow(r), snapshotMap.get(r.id), skinMeta);
  });
  return json({ items });
}

async function defaultNewProgramSkin(db: D1Database): Promise<{ slug: string; kind: string } | null> {
  const active = await first<{ slug: string; kind: string }>(
    db,
    `SELECT slug, kind FROM skins WHERE is_active = 1 ORDER BY is_builtin ASC, created_at DESC, name ASC LIMIT 1`,
  );
  if (active?.slug) return active;
  return first<{ slug: string; kind: string }>(db, `SELECT slug, kind FROM skins ORDER BY is_builtin ASC, created_at DESC, name ASC LIMIT 1`);
}


export async function handleProgramCreate(request: Request, env: CloudEnv): Promise<Response> {
  let body: { name?: string; draft?: { items?: unknown; skin?: unknown } } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  const name = body.name?.trim() ?? "";
  if (!name) return nestError("프로그램 이름이 필요해요", 400);
  let draft;
  try {
    draft = await asDraft(env.DB, {
      name,
      status: "draft",
      items: body.draft?.items ?? [{ id: "guide-1", type: "guide", durationSec: 10, label: "시작 카운트다운" }],
      // 스킨을 지정하지 않으면 아래에서 기본 스킨으로 바꾼다. 검증 단계에서는 존재하지 않는 slug 를 써서
      // HTML 스킨 단계 검증(screenId 필수)에 걸리지 않게 한다.
      skin: body.draft?.skin ?? {
        id: "neon-arcade",
        options: { pointColor: "#C8F31D", nextLeadSec: 10 },
      },
    });
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "프로그램 draft가 올바르지 않아요", 400);
  }
  // 요청한 스킨이 없으면(예전 기본값 neon-arcade / wod-chalkboard 등) 빌더 드롭다운의 첫 번째 활성 스킨으로 저장한다.
  // 그래야 새 프로그램을 열자마자 보이는 스킨과 저장된 스킨이 같아 저장 안 된 변경으로 표시되지 않는다.
  if (!(await findSkinByIdOrSlug(env.DB, draft.skin.id))) {
    const fallback = await defaultNewProgramSkin(env.DB);
    if (fallback && fallback.slug !== draft.skin.id) {
      // 다시 검증하지 않는다: HTML 스킨 검증은 모든 단계에 screenId 를 요구하는데,
      // 새 프로그램의 기본 단계(시작 카운트다운)에는 screenId 가 없고 빌더가 열 때 채운다.
      const skin = { ...draft.skin, id: fallback.slug };
      if (fallback.kind === "html" || fallback.kind === "tokens") skin.kind = fallback.kind;
      else delete skin.kind;
      draft = { ...draft, skin };
    }
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at, rev)
     VALUES (?, ?, 'draft', ?, ?, NULL, ?, ?, 0)`,
    id,
    name,
    stringifyJsonColumn(draft),
    now,
    now,
    now,
  );
  const row = await loadProgram(env.DB, id);
  return json(withProgramRev(presentProgram(toPresentProgramRow(row!), null), row), 201);
}

export async function handleProgramGet(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await loadProgram(env.DB, id);
  if (!row) return nestError("프로그램을 찾을 수 없어요", 404);
  const published = await getPublishedSnapshot(env.DB, row.id, row.published_version);
  const skinMeta = await skinMetaForDraft(env.DB, parseJsonColumn(row.draft, {}));
  return json(withProgramRev(presentProgram(toPresentProgramRow(row), published, skinMeta), row));
}

export async function handleProgramSave(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await loadProgram(env.DB, id);
  if (!current) return nestError("프로그램을 찾을 수 없어요", 404);
  let body: {
    name?: string;
    draft?: { items?: unknown; skin?: unknown };
    items?: unknown;
    skin?: unknown;
    rev?: number;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  let draft;
  try {
    draft = await asDraft(env.DB, mergeDraftBody(body, current));
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "프로그램 draft가 올바르지 않아요", 400);
  }
  const missingRev = programSaveMissingRevResponse(body.rev);
  if (missingRev) return missingRev;
  const expectedRev = body.rev as number;
  const name = body.name?.trim() || current.name;
  const now = new Date().toISOString();
  const draftJson = stringifyJsonColumn(draft);
  const locked = await updateWithRev(
    env,
    "programs",
    id,
    expectedRev,
    "name = ?, status = 'draft', draft = ?, draft_updated_at = ?",
    [name, draftJson, now],
  );
  if (!locked.ok) {
    if (locked.reason === "not_found") return nestError("프로그램을 찾을 수 없어요", 404);
    return nestConflict({ message: "다른 곳에서 변경됨, 새로고침 필요" });
  }
  const row = await loadProgram(env.DB, id);
  const published = await getPublishedSnapshot(env.DB, row!.id, row!.published_version);
  const skinMeta = await skinMetaForDraft(env.DB, parseJsonColumn(row!.draft, {}));
  return json(withProgramRev(presentProgram(toPresentProgramRow(row!), published, skinMeta), row));
}

export async function handleProgramPublish(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await loadProgram(env.DB, id);
  if (!current) return nestError("프로그램을 찾을 수 없어요", 404);
  const draft = parseJsonColumn<{ items: SharedProgram["items"]; skin: SharedProgram["skin"] }>(
    current.draft,
    { items: [], skin: { id: "neon-arcade", options: { pointColor: "#C8F31D", nextLeadSec: 10 } } },
  );
  const nextVersion = (current.published_version ?? 0) + 1;
  const skinRow = await findSkinByIdOrSlug(env.DB, draft.skin.id);
  const skinKind = skinRow?.kind ?? "tokens";
  const skinTokens = skinRow && skinKind === "tokens" ? parseJsonColumn<Record<string, unknown>>(skinRow.tokens, {}) : {};
  const screenRows = skinRow && skinKind === "html" ? await loadProgramScreens(env.DB, skinRow.id) : [];
  const publishScreenRefs = screenRows.map(screenRowToPublishRef);
  const missingVideos = collectMissingPublishVideos(draft.items, { skinKind, screens: publishScreenRefs });
  const missingMessage = missingPublishVideosMessage(missingVideos);
  if (missingMessage) return nestError(missingMessage, 400);
  // 분할 화면(슬롯 2개 이상)은 모든 칸에 영상이 있어야 게시 (draft 저장은 허용)
  const missingSlots = collectMissingPublishSlotVideos(draft.items, { skinKind, screens: publishScreenRefs });
  const missingSlotsMessage = missingPublishSlotVideosMessage(missingSlots);
  if (missingSlotsMessage) return nestError(missingSlotsMessage, 400);
  if (skinKind === "html") {
    const missingScreens = collectMissingHtmlProgramScreens(draft.items, publishScreenRefs);
    const missingScreensMsg = missingPublishScreensMessage(missingScreens);
    if (missingScreensMsg) return nestError(missingScreensMsg, 400);
    try {
      validateHtmlProgramSteps(draft.items, publishScreenRefs, "publish");
    } catch (error) {
      return nestError(error instanceof Error ? error.message : "프로그램 draft가 올바르지 않아요", 400);
    }
  }
  let screens;
  let videos;
  try {
    screens =
      skinRow && skinKind === "html" ? await freezeHtmlSkinScreens(env.DB, skinRow.id, draft.items) : undefined;
    videos = await freezeVideos(env.DB, draft.items);
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "프로그램 draft가 올바르지 않아요", 400);
  }
  const skin = {
    ...draft.skin,
    kind: skinKind as "html" | "tokens",
    tokens: skinKind === "tokens" ? skinTokens : undefined,
    screens,
  };
  let base;
  try {
    base = validateProgram({
      id: current.id,
      name: current.name,
      status: "published",
      draftUpdatedAt: current.draft_updated_at,
      publishedVersion: nextVersion,
      skin,
      items: draft.items,
    });
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "프로그램 draft가 올바르지 않아요", 400);
  }
  // 게시 시점에만 오디오 id 를 url 로 풀어 스냅샷에 넣습니다(draft 는 그대로).
  const resolvedSkin = await resolveCloudSkinAudio(env.DB, base.skin);
  const snapshot: PublishedSnapshot = { ...base, skin: resolvedSkin, videos };
  const versionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const snapshotJson = stringifyJsonColumn(snapshot);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO program_versions (id, program_id, version, published_at, snapshot) VALUES (?, ?, ?, ?, ?)`,
    ).bind(versionId, id, nextVersion, now, snapshotJson),
    env.DB.prepare(
      `UPDATE programs SET status = 'published', published_version = ?, updated_at = ? WHERE id = ?`,
    ).bind(nextVersion, now, id),
  ]);
  const row = await loadProgram(env.DB, id);
  const published = await getPublishedSnapshot(env.DB, row!.id, row!.published_version);
  return json(presentProgram(toPresentProgramRow(row!), published));
}

export async function handleProgramVersions(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const program = await loadProgram(env.DB, id);
  if (!program) return nestError("프로그램을 찾을 수 없어요", 404);
  const rows = await query<{ id: string; version: number; published_at: string; snapshot: string }>(
    env.DB,
    `SELECT id, version, published_at, snapshot FROM program_versions WHERE program_id = ? ORDER BY version DESC`,
    id,
  );
  return json({
    items: rows.map((version) => {
      const snap = parseJsonColumn<PublishedSnapshot>(version.snapshot, {} as PublishedSnapshot);
      return {
        id: version.id,
        version: version.version,
        name: snap.name,
        publishedAt: version.published_at,
        stepCount: expand(snap, snap.videos ?? {}).length,
        skin: snap.skin,
      };
    }),
  });
}

export async function handleProgramDelete(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await loadProgram(env.DB, id);
  if (!current) return nestError("프로그램을 찾을 수 없어요", 404);
  // 지점에 노출 중(store_programs.is_visible = 1)인 프로그램이면 삭제 불가. 호환용 stores.program_id 도 함께 본다.
  // 노출을 해제하면 행은 is_visible = 0 으로 남으므로, 숨김 행만 남은 경우는 막지 않는다.
  const storeRow = await first<{ n: number }>(
    env.DB,
    `SELECT (SELECT COUNT(*) FROM stores WHERE program_id = ?) + (SELECT COUNT(*) FROM store_programs WHERE program_id = ? AND is_visible = 1) AS n`,
    id,
    id,
  );
  const blocked = programDeleteBlockedMessage(Number(storeRow?.n ?? 0));
  if (blocked) {
    // 이 프로그램이 노출 중인 지점 이름(호환용 stores.program_id 포함)
    const storeNames = (
      await query<{ name: string }>(
        env.DB,
        `SELECT name FROM stores
          WHERE program_id = ? OR id IN (SELECT store_id FROM store_programs WHERE program_id = ? AND is_visible = 1)
          ORDER BY name ASC`,
        id,
        id,
      )
    ).map((row) => row.name);
    const message = storeNames.length
      ? `지점에 설정된 프로그램은 삭제할 수 없어요 (지점: ${storeNames.join(", ")}). 먼저 해당 지점에서 프로그램 노출을 해제하세요.`
      : blocked;
    return nestConflict({ message, stores: storeNames });
  }
  // 숨김(is_visible = 0) store_programs 행과 program_versions 를 먼저 지우고 프로그램을 지운다 (한 트랜잭션).
  // 확인 뒤 다른 지점에서 다시 노출되면 아무것도 지우지 않고 409 를 돌려준다.
  const guard = `NOT EXISTS (SELECT 1 FROM stores WHERE program_id = ?)
      AND NOT EXISTS (SELECT 1 FROM store_programs WHERE program_id = ? AND is_visible = 1)`;
  const results = await env.DB.batch([
    env.DB.prepare(`DELETE FROM store_programs WHERE program_id = ? AND is_visible = 0 AND ${guard}`).bind(id, id, id),
    env.DB.prepare(`DELETE FROM program_versions WHERE program_id = ? AND ${guard}`).bind(id, id, id),
    env.DB.prepare(`DELETE FROM programs WHERE id = ? AND ${guard}`).bind(id, id, id),
  ]);
  if (Number(results[2]?.meta?.changes ?? 0) === 0 && (await loadProgram(env.DB, id))) {
    return nestConflict({ message: programDeleteBlockedMessage(1) ?? "지점에 설정된 프로그램은 삭제할 수 없어요" });
  }
  return json({ ok: true });
}