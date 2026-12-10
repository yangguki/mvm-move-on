-- 0003_video_folders 되돌리기 (수동 실행용, migrations 폴더 밖에 둠).
-- 영상의 R2 키·URL·이름·프로그램은 건드리지 않는다. 폴더 분류 정보만 사라진다.
-- 실행 전 백업 권장: wrangler d1 export mvn --local --output backup.sql (운영은 --remote, 승인 후)
--
-- SQLite/D1(3.35+)은 인덱스가 걸린 컬럼을 DROP COLUMN 할 수 없으므로 인덱스를 먼저 지운다.
-- videos.folder_id 에는 REFERENCES 를 걸지 않았으므로 DROP COLUMN 이 가능하다.

DROP INDEX IF EXISTS videos_folder_id_idx;
UPDATE videos SET folder_id = NULL;
ALTER TABLE videos DROP COLUMN folder_id;
DROP INDEX IF EXISTS folders_parent_name_key_uq;
DROP INDEX IF EXISTS folders_parent_id_idx;
DROP TABLE IF EXISTS folders;
DELETE FROM d1_migrations WHERE name = '0003_video_folders.sql';

-- 대안: 앱만 이전 버전으로 되돌리고 테이블/컬럼은 그대로 둬도 된다(구버전은 folders·folder_id 를 읽지 않음).
