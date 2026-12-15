-- 0005_store_programs 되돌리기 (수동 실행용, migrations 폴더 밖에 둠).
-- 지점·프로그램 데이터와 stores.program_id 는 건드리지 않는다. 지점별 프로그램 설정(store_programs)만 사라진다.
-- 주의: 0005 적용 뒤 store_programs 에서 바꾼 내용(추가·숨김·순서)은 되돌려도 stores.program_id 에 반영되지 않는다.
-- 실행 전 백업 권장: wrangler d1 export mvn --local --output backup.sql (운영은 --remote, 승인 후)

DROP INDEX IF EXISTS store_programs_store_sort_idx;
DROP TABLE IF EXISTS store_programs;
DELETE FROM d1_migrations WHERE name = '0005_store_programs.sql';

-- 대안: 앱만 이전 버전으로 되돌리고 테이블은 그대로 둬도 된다(구버전은 store_programs 를 읽지 않음).
