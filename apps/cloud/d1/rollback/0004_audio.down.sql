-- 0004_audio 되돌리기 (수동 실행용, migrations 폴더 밖에 둠).
-- 프로그램·영상 데이터는 건드리지 않는다. 올린 음원·음성 팩 정보(audio_assets, voice_packs)만 사라진다.
-- R2 의 audio/ 객체는 이 SQL 로 지워지지 않는다.
-- 실행 전 백업 권장: wrangler d1 export mvn --local --output backup.sql (운영은 --remote, 승인 후)

DROP TABLE IF EXISTS voice_packs;
DROP INDEX IF EXISTS audio_assets_kind_idx;
DROP TABLE IF EXISTS audio_assets;
DELETE FROM d1_migrations WHERE name = '0004_audio.sql';

-- 대안: 앱만 이전 버전으로 되돌리고 테이블은 그대로 둬도 된다(구버전은 audio_assets·voice_packs 를 읽지 않음).
