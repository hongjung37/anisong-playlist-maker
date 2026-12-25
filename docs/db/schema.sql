-- AniTune PostgreSQL 스키마 (설계안)
-- 앱은 아직 이 스키마를 쓰지 않는다. 적용 순서는 docs/storage-and-migration.md 참고.

create table accounts (
  -- 앱의 accountKey. local_default | anon_<visitor> | yt_<channel> | sp_<user>
  account_key       text primary key,
  taste_profile     jsonb,
  last_playlist     jsonb,
  anilist_username  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table playlist_history (
  account_key  text        not null references accounts on delete cascade,
  id           text        not null,
  title        text        not null,
  track_count  integer     not null check (track_count >= 0),
  mode         text        not null check (mode in ('gemini', 'demo-fallback')),
  pinned       boolean     not null default false,
  request      jsonb,
  playlist     jsonb       not null,
  created_at   timestamptz not null,
  primary key (account_key, id)
);
create index playlist_history_recent
  on playlist_history (account_key, pinned desc, created_at desc);

create table custom_presets (
  account_key  text        not null references accounts on delete cascade,
  id           text        not null,
  label        text        not null,
  data         jsonb       not null,
  position     integer     not null,
  created_at   timestamptz not null,
  primary key (account_key, id)
);

create table known_tracks (
  id             bigint generated always as identity primary key,
  account_key    text not null references accounts on delete cascade,
  raw_title      text not null,
  channel_title  text,
  video_id       text,
  source_name    text not null,
  scene          text check (scene in ('anime', 'vocaloid', 'rhythm_doujin')),
  created_at     timestamptz not null default now()
);
create unique index known_tracks_by_video
  on known_tracks (account_key, video_id) where video_id is not null;
create index known_tracks_by_account on known_tracks (account_key);

create table watched_anime (
  account_key  text        not null references accounts on delete cascade,
  id           text        not null,
  title        text        not null,
  title_key    text        not null, -- 소문자, 공백 하나로 정리한 제목
  status       text        not null,
  rating       text,
  genre        text,
  rank         integer check (rank between 1 and 9999),
  note         text,
  source       text        not null check (source in ('notion', 'manual')),
  added_at     timestamptz not null,
  primary key (account_key, id),
  unique (account_key, title_key)
);

-- 곡과 영상의 매칭은 모두가 함께 쓰고, "아는 곡" 표시는 계정별로 나눈다.
create table youtube_matches (
  track_key            text primary key, -- 정규화한 "곡명::아티스트"
  video_id             text        not null,
  candidate_video_ids  text[]      not null default '{}',
  title                text        not null,
  artist               text        not null,
  updated_at           timestamptz not null default now()
);

create table youtube_known_tracks (
  account_key  text not null references accounts on delete cascade,
  track_key    text not null references youtube_matches on delete cascade,
  primary key (account_key, track_key)
);

create table youtube_quota (
  pt_date       date primary key, -- 태평양 시간 기준 날짜
  used_units    integer     not null default 0 check (used_units >= 0),
  exhausted     boolean     not null default false,
  search_calls  integer     not null default 0,
  write_calls   integer     not null default 0,
  read_calls    integer     not null default 0,
  cache_hits    integer     not null default 0,
  updated_at    timestamptz not null default now()
);

create table shares (
  id            text primary key check (id ~ '^[0-9a-z]{12}$'),
  owner_key     text        not null, -- 계정이 지워져도 링크는 남는다
  content_hash  text        not null,
  playlist      jsonb       not null,
  created_at    timestamptz not null default now()
);
create index shares_by_owner on shares (owner_key, created_at desc);
