# 저장소 구조와 DB 전환

## 지금 구조

도메인 모듈은 파일 경로를 모른다. `getRepositories()`가 돌려주는 `DocumentRepository<T>`만 쓴다.

```text
profile-store ─┐
watched-anime ─┤
youtube-cache ─┼─ DocumentRepository<T> ─┬─ JsonFileRepository  (기본, .data/*.json)
youtube-quota ─┤   get / update /         └─ MemoryRepository    (ANITUNE_STORAGE=memory)
share ─────────┘   delete / listKeys / assertWritable
```

| 저장소 | 키 | 파일 |
| --- | --- | --- |
| `users` | accountKey | `.data/users/<key>.json` |
| `watchedAnime` | `default` 또는 accountKey | `.data/watched-anime.json`, `.data/watched/<key>.json` |
| `youtubeCache` | `default` | `.data/youtube-cache.json` |
| `youtubeQuota` | `default` | `.data/youtube-quota.json` |
| `shares` | 공유 ID | `.data/shares/<id>.json` |

v1에서 쓰던 파일은 이름과 형식이 그대로라 옮길 필요가 없다.

### 인터페이스가 보장하는 것

`src/lib/__tests__/storage.test.ts`의 계약 테스트가 모든 구현에 같은 조건을 건다.

- 같은 키의 `update`는 순서대로 실행된다. 동시에 25번 더하면 결과도 25다.
- mutator가 `null`을 돌려주면 쓰지 않는다.
- mutator가 실패하면 문서는 그대로이고, 다음 `update`는 정상 동작한다.

JSON 구현은 임시 파일에 쓴 뒤 이름을 바꾸고, 깨진 파일은 `*.corrupt-<시각>`으로 남긴다.

### JSON 구현의 한계

- 쓰기 순서는 **한 프로세스 안에서만** 지켜진다. 서버를 두 대 이상 띄우면 마지막 쓰기가 이긴다.
- 디스크가 사라지는 환경(Vercel 등 서버리스)에서는 데이터가 남지 않는다.
- 유튜브 캐시는 문서 하나라 한 곡을 저장할 때도 전체를 다시 쓴다. 지금 크기(약 1.2MB)에서는 괜찮지만 10MB 근처가 되면 옮기는 편이 낫다.

이 셋 중 하나라도 걸리면 DB로 옮긴다.

## PostgreSQL로 옮기기

스키마는 [`db/schema.sql`](db/schema.sql)에 있다. 문서 전체를 `jsonb` 하나로 넣는 대신, 자주 따로 고치는 목록(히스토리, 프리셋, 아는 곡, 본 작품)만 표로 나눴다.

### 1단계: 같은 인터페이스로 갈아 끼우기

가장 작은 변경은 `DocumentRepository`를 그대로 구현하는 것이다. `update`는 트랜잭션과 행 잠금으로 만든다.

```sql
begin;
select ... from accounts where account_key = $1 for update;
-- mutator 실행
insert into accounts (...) values (...)
  on conflict (account_key) do update set ...;
commit;
```

행이 아직 없을 때는 `for update`가 잠글 대상이 없다. `pg_advisory_xact_lock(hashtext($1))`을 먼저 잡아 첫 쓰기끼리 겹치지 않게 한다.

구현을 추가한 뒤 할 일:

1. `src/lib/storage/index.ts`의 `getRepositories`에 `postgres` 분기를 넣는다.
2. `storage.test.ts`의 `implementations` 표에 한 줄을 더해 계약 테스트를 통과시킨다.

### 2단계: 기존 데이터 넣기

1. 서버를 멈추거나 읽기 전용으로 두고 `.data`를 통째로 백업한다.
2. `users/*.json`을 읽어 `accounts` → `playlist_history` → `custom_presets` → `known_tracks` 순서로 넣는다. `known_tracks`에는 `manualKnownTracks`만 넣는다. 유튜브에서 가져온 목록은 `taste_profile` 안에 그대로 둔다.
3. `watched-anime.json`은 `local_default` 계정으로, `watched/*.json`은 파일 이름의 계정으로 넣는다.
4. `youtube-cache.json`의 `entries`는 `youtube_matches`로, 각 항목의 `knownByAccounts`는 `youtube_known_tracks`로 나눈다. 계정 행이 없는 키는 `accounts`에 먼저 만든다.
5. `shares/*.json`을 `shares`에 넣는다. 계정 문서의 `shares` 목록은 `owner_key`로 다시 만들 수 있으니 넣지 않는다. ID가 바뀌면 이미 퍼진 링크가 깨지므로 그대로 쓴다.
6. `youtube-quota.json`은 하루짜리 값이라 버려도 된다.
7. 파일 수와 행 수를 비교하고, 계정 몇 개를 골라 `/api/user/state` 응답이 전과 같은지 본다.

모든 `insert`에 `on conflict do nothing`을 붙이면 중간에 실패해도 처음부터 다시 돌릴 수 있다.

### 되돌리기

전환 후 문제가 생기면 `ANITUNE_STORAGE`를 `json`으로 되돌리고 백업한 `.data`를 쓴다. 그 사이 DB에 쌓인 데이터는 돌아오지 않으므로, 첫날은 새 공유 링크가 적은 시간에 옮긴다.
