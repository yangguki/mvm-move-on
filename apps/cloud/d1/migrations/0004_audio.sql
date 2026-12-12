-- 배경음악·카운트다운 음성 팩 (1단계: 테이블만 추가). 기존 테이블·데이터는 건드리지 않는다.
-- R2 키는 audio/ 아래(audio_assets.r2_key), 형식은 mp3 만 허용(앱에서 검사).
-- 롤백: apps/cloud/d1/rollback/0004_audio.down.sql 참고.

-- 올린 음원 1개 = 1행. kind: music(배경음악) | voice(카운트다운 음성 cue)
CREATE TABLE audio_assets (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('music', 'voice')),
  r2_key TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  duration_sec REAL NOT NULL DEFAULT 0,
  size_bytes INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX audio_assets_kind_idx ON audio_assets (kind);

-- 카운트다운 음성 팩 1개 = 1행. 프로그램은 skin.options.musicId / voicePackId 로 연결한다.
-- cues: JSON 객체 {countdown5, countdown4, countdown3, countdown2, countdown1, go} → audio_assets.id.
-- 팩마다 자기 go 를 가지며, 없는 cue 는 앱에서 기본 음성으로 대체한다.
-- 사용 중인 음원·팩 삭제는 앱에서 막는다.
CREATE TABLE voice_packs (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  cues TEXT NOT NULL DEFAULT '{}',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
