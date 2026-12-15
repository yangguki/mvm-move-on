import { api } from "@/lib/api";

export type StoreProgramItem = {
  programId: string;
  name: string;
  publishedVersion: number;
  isVisible: boolean;
  sortOrder: number | null;
  exposed: boolean;
  /** store_programs 행이 없고 예전 stores.program_id 로만 지정된 경우 표시용 */
  fromLegacy?: boolean;
};

type StoreProgramsResponse = { storeId: string; programId: string | null; items: StoreProgramItem[] };

/** 노출 항목(순서대로) + 미노출 항목(이름순). 행이 전혀 없고 예전 지정이 있으면 그 프로그램을 노출로 보여 준다. */
export function normalizeStorePrograms(res: StoreProgramsResponse): StoreProgramItem[] {
  const anyConfigured = res.items.some((item) => item.sortOrder !== null);
  const items = res.items.map((item) => ({ ...item }));
  if (!anyConfigured && res.programId) {
    const legacy = items.find((item) => item.programId === res.programId);
    if (legacy) {
      legacy.isVisible = true;
      legacy.fromLegacy = true;
    }
  }
  const exposed = items.filter((item) => item.isVisible);
  const hidden = items.filter((item) => !item.isVisible).sort((a, b) => a.name.localeCompare(b.name));
  return [...exposed, ...hidden];
}

export async function loadStorePrograms(storeId: string): Promise<StoreProgramItem[]> {
  const res = await api<StoreProgramsResponse>(`/admin/v1/stores/${storeId}/programs`);
  return normalizeStorePrograms(res);
}

export async function saveStorePrograms(storeId: string, items: StoreProgramItem[]): Promise<void> {
  let order = 0;
  const payload = items.map((item) => ({
    programId: item.programId,
    isVisible: item.isVisible,
    sortOrder: item.isVisible ? order++ : 0,
  }));
  // 미노출 항목도 함께 보내 지점에 "설정됨(숨김)"으로 남긴다. 그래야 모두 숨겼을 때 예전 지정으로 돌아가지 않는다.
  payload.forEach((p) => {
    if (!p.isVisible) p.sortOrder = order++;
  });
  await api(`/admin/v1/stores/${storeId}/programs`, { method: "PUT", body: JSON.stringify({ items: payload }) });
}
