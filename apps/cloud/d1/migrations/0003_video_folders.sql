-- 운동 영상 폴더 (DB가 폴더의 기준). R2 키/URL은 바꾸지 않는다.
-- 롤백: apps/cloud/d1/rollback/0003_video_folders.down.sql 참고.

CREATE TABLE folders (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  -- 대소문자 무시 중복 검사용 (앱에서 NFC + toLowerCase로 채움)
  name_key TEXT NOT NULL,
  parent_id TEXT,
  -- 1 = 최상위 바로 아래, 최대 3단계
  depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 3),
  -- 표시용 전체 경로 (예: "하체/스쿼트류")
  path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (parent_id) REFERENCES folders (id) ON DELETE RESTRICT
);

-- 같은 상위 폴더 안에서 같은 이름(대소문자 무시) 금지. 최상위는 parent_id NULL → ''로 묶음.
CREATE UNIQUE INDEX folders_parent_name_key_uq ON folders (COALESCE(parent_id, ''), name_key);
CREATE INDEX folders_parent_id_idx ON folders (parent_id);

-- NULL = 최상위(운동 영상). 폴더 삭제는 앱에서 비어 있을 때만 허용.
-- 롤백 시 DROP COLUMN 이 가능하도록 REFERENCES 는 걸지 않는다(무결성은 앱에서 보장).
ALTER TABLE videos ADD COLUMN folder_id TEXT;
CREATE INDEX videos_folder_id_idx ON videos (folder_id);
