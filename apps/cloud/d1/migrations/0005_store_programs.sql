-- 지점별 프로그램 관리 (1단계: 테이블 추가 + 기존 stores.program_id 이관).
-- 기존 테이블·데이터는 지우거나 바꾸지 않는다. stores.program_id 컬럼은 호환을 위해 그대로 둔다.
-- 새 지점은 빈 상태로 시작하고, 새로 게시된 프로그램은 기본적으로 어느 지점에도 노출되지 않는다(앱에서 처리).
-- 롤백: apps/cloud/d1/rollback/0005_store_programs.down.sql 참고.

-- 지점 1곳 × 프로그램 1개 = 1행. 지점 또는 프로그램이 삭제되면 해당 행도 함께 삭제된다.
-- is_visible: 1 = 지점에 노출, 0 = 숨김. sort_order: 지점 안에서의 표시 순서.
CREATE TABLE store_programs (
  store_id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_visible INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (store_id, program_id),
  FOREIGN KEY (store_id) REFERENCES stores (id) ON DELETE CASCADE,
  FOREIGN KEY (program_id) REFERENCES programs (id) ON DELETE CASCADE
);

CREATE INDEX store_programs_store_sort_idx ON store_programs (store_id, sort_order);

-- 기존 지점별 배정(stores.program_id)을 옮긴다. 순서 0, 노출 1.
-- 시각은 지점의 updated_at(ISO 문자열)을 그대로 쓴다.
INSERT INTO store_programs (store_id, program_id, sort_order, is_visible, created_at, updated_at)
SELECT id, program_id, 0, 1, updated_at, updated_at
FROM stores
WHERE program_id IS NOT NULL;
