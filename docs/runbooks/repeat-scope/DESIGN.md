# next49 Design: Repeat Scope (`이번만 / 이번부터`) in the Time Sheet

Status: Design + SQL Draft + Flag-Gated Client (`REPEAT_SCOPE` default OFF)  
Baseline worktree: `D:\flowme-work\gemini\next49-repeat-20261214` (based on live `next44b`)  
UX Contract: `r7-repeat-scope.html`, `INDEX-repeat-drag.md`  
Prior Hold Evidence: `codex-next42-20261213.md` §4

---

## 1. Current Data Model & Server Architecture (as of `next44b`)

### 1.1 Database Tables (`flowme_private`)

All task-unit tables live in `flowme_private` with `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` and **no RLS policies** — direct table access is revoked from `public, anon, authenticated, service_role`. Every read and write flows through `SECURITY DEFINER` RPCs that derive ownership from `auth.uid()` and check `flowme_private.live_session_v1()`.

| Table | Primary Key | Relevant Columns & Triggers |
|---|---|---|
| `tu_accounts_v1` | `(owner_id)` | `state ('legacy'\|'moved'\|'returned')`, `epoch`, `seq` (monotonic account cursor), `purge_floor`, `settings` |
| `tu_repeats_v1` | `(owner_id, id)` | `id ('repeat-<uuid>')`, `folder_id`, `title`, `memo`, `"time"`, `checklist`, `rule` (jsonb), `start_date` (date), `ends` (jsonb: `none` \| `until` \| `count`), `stopped_on` (date, exclusive), `prev_repeat_id` (lineage link), `notify_off`, `origin`, `ext`, `groups`, `delete_batch`, `goal` (jsonb), `own_values` (jsonb, default `'{}'`), `seq`, `deleted_at`. Trigger: `tu_repeats_own_values_default_v1` (`BEFORE INSERT`). |
| `tu_occurrences_v1` | `(owner_id, repeat_id, day)` | `status ('open'\|'done'\|'skipped'\|'detached')`, `percent`, `"time"`, `title_snapshot`, `done_on` (date), `done_item_ids` (jsonb array), `detached_task_id`, `memo`, `amount`, `started_at`, `done_kind ('full'\|'partial')`, `ext` (`recVer`, `version: {s, row}`, `textMarks`, `own_values`, `notify_off`), `at_ms`, `device_id`, `seq`, `deleted_at`. Trigger: `tu_occ_record_version_v1` (`BEFORE UPDATE`, preserves `ext.recVer` when `(NEW.ext#>>'{version,row}')::bigint = NEW.seq`). |
| `tu_tasks_v1` | `(owner_id, id)` | Ordinary tasks; detached occurrences become tasks with `repeat_from = {"repeat_id": "<id>", "day": "YYYY-MM-DD"}`. Trigger: `tu_record_version_v1` (`repeat_from` is NOT in `RECORD_FIELDS`, so updating `repeat_from` leaves `ext.recVer` untouched). |
| `tu_record_notes_v1` | `(owner_id, target_type, target_id, day)` | Independent progress notes (`target_type in ('task','repeat')`, `fields`, `version`). Wire invariant (`model/wire.ts`): `(deleted_at !== null) === (Object.keys(fields).length === 0)`. |
| `tu_time_blocks_v1` | `(owner_id, id)` | `target_type ('task'\|'repeat')`, `target_id`, `day`, `start_min`, `minutes`, `seq`, `deleted_at`. (v1 writes `'task'` only; schema supports `'repeat'`.) |
| `tu_anchor_series_v1` | `(owner_id, id)` | Anchor-relative repeat templates (`20261207130000`). Holds `projection_id` (current live `tu_repeats_v1.id`), `definition` (repeat draft without days), `ext.past` (prior projection IDs). |
| `tu_ops_v1` | `(owner_id, op_id)` | Idempotency & undo receipt ledger: `op_id`, `cmd_id`, `batch_id`, `epoch`, `seq`, `device_id`, `kind`, `entity_id`, `payload` (jsonb), `result`, `effect` (jsonb), `client_at`, `server_at`. No CHECK constraint on `kind` (already stores `tu_apply_*` ops and `flow-action-*` receipts). |
| `tu_alarm_log_v1` | `(owner_id, endpoint_key, kind, item_key, round_day, start_min)` | Alarm dispatch ledger (`20261207120000`). `item_key` is the active `repeat_id` returned by `tu_alarm_rounds_v1`. |

### 1.2 Server Handlers & Sync Path Today

- **HTTP handler**: `app/api/alpha/tasks/route.ts` -> `lib/flow/task-unit/server/tasks-handler.ts`.
  - Verifies origin, bearer token, `POST /auth/v1/user`, read-level gate (`server/read-gate.ts`), signs apply batches with HMAC-SHA256 (`FLOWME_ALPHA_M3_SIGNING_KEY`, `server/proof.ts`), and calls PostgREST RPCs `public.flowme_tu_{open,start,pull,lookup,apply}_v1` (or `_v2` when `seriesReadOpen`).
- **Existing `repeat.split` in `tu_dispatch_stage3` (`20261126160000`) & `stage3-decision.ts`**:
  - Updates `R1`: `ends = {kind: 'until', date: day - 1}`, `stopped_on = day`.
  - Inserts `R2`: `id = newId`, `prev_repeat_id = R1.id`, `start_date = row.start_date`, `ends = row.ends`, etc.
  - **Does NOT touch** `tu_occurrences_v1`, `tu_tasks_v1.repeat_from`, `tu_record_notes_v1`, or `tu_anchor_series_v1`.
- **Projection (`lib/flow/task-unit/repeat/projection.ts`) & Alarms (`flowme_private.tu_alarm_rounds_v1`)**:
  - Both `repeatHistory.owner(repeat, day)` and `tu_alarm_rounds_v1` only walk the `prev_repeat_id` lineage when `day <= today`.
  - For `day > today`, `R2` only inspects `tu_occurrences_v1` rows keyed by `repeat_id = R2.id`.

### 1.3 Root Cause of the `next42` §4 Hold

1. **Moved (detached) occurrence reappears after split**:
   - On `today = 12/13`, detaching `12/14` to `12/15` writes `occ(R1, 12/14, status='detached', detached_task_id=T1)` and task `T1(do_date=12/15, repeat_from={repeat_id:R1, day:12/14})`.
   - Splitting `R1 -> R2` at `12/13` via `repeat.split` leaves `occ(R1, 12/14)` on `R1` only.
   - Because `12/14 > today (12/13)`, `projectRepeats` does not check `R1` for `R2` on `12/14`, so a ghost open occurrence of `R2` reappears on `12/14` (and then vanishes again once `today` reaches `12/14`).
2. **Done occurrence on split day & detaching done occurrence**:
   - `occ.put` clears `done_on = null` whenever `status !== 'done'`.
   - Splitting at a completed `day` (`status = 'done'`) must never detach, rewrite, or drop `day`'s completion, `done_on`, time, or `tu_record_notes_v1`; instead, the split takes effect from the next scheduled occurrence after `day`.
3. **Orphaned future `'이번만'` exceptions**:
   - Any future `12/10+` occurrence edited `'이번만'` (custom time, `skipped` / pause period, memo, title, checklist, early `done`) on `R1` is silently ignored by `R2` after a plain `repeat.split`, and `tu_alarm_rounds_v1` fires at the wrong time or fires for a skipped/detached day.

---

## 2. Core Rule & Exact Split Algorithm

> **One Simple Rule**:
> - **이번만** = existing single-occurrence `occ.put` path (unchanged).
> - **이번부터** = in **one server transaction** (one RPC):
>   1. End the old series `R1` the day before `effectiveSplitDay` (`ends = {kind:'until', date: effectiveSplitDay - 1}`, `stopped_on = effectiveSplitDay`), leaving every past/done occurrence, their `done_on` dates, records, notes, and `'이번만'` exceptions dated `< effectiveSplitDay` completely untouched on `R1`.
>   2. Start a new series `R2` (`prev_repeat_id = R1.id`, `start_date = effectiveSplitDay`, `time = newTime`, `ends = remainingEnd`).
>   3. Carry over every live occurrence exception dated `>= effectiveSplitDay` (and its linked detached task `repeat_from` / `tu_record_notes_v1` / `tu_time_blocks_v1` / `tu_anchor_series_v1`) onto `R2`, tombstoning the carried source rows on `R1` so no duplicate/ghost rows remain in projection, history, or alarms.
>   4. Guard by `requestId` idempotency in `tu_ops_v1` and store an exact structured receipt so a matching undo RPC reverses the entire transaction atomically.

### 2.1 Step-by-Step Server Algorithm (`flowme_private.tu_repeat_split_scope_v1`)

1. **Authenticate & Verify Proof**:
   - `actor := auth.uid()`. Reject `'unauthenticated'` if `actor is null` or `flowme_private.live_session_v1() is not true`.
   - Validate `request_text` (<= 65,536 bytes, valid JSON object) and `proof` (64-char hex HMAC-SHA256 of `actor || '\nflowme-tu-repeat-scope/1\n' || request_text` using `flowme_private.alpha_command_signing_keys_v1`).
   - Validate request keys & types: `schema = 'flowme-tu-repeat-scope/1'`, `epoch` (uint >= 1), `deviceId` (1..64), `requestId` (`^[A-Za-z0-9_-]{1,120}$`), `repeatId` (`^repeat-<uuid>$`), `newRepeatId` (`^repeat-<uuid>$`, `<> repeatId`), `baseSeq` (uint), `day` (`YYYY-MM-DD`), `newTime` (`null` or `HH:MM[:SS]`), optional `occBaseSeq` (uint), optional `cursor` (uint), optional `clientAt` (millis).
2. **Serialize Owner & Check Account Mode**:
   - `SELECT * INTO account FROM flowme_private.tu_accounts_v1 WHERE owner_id = actor FOR UPDATE;`
   - If not found or `account.state <> 'moved'` -> `'not-enabled'`.
   - Re-verify `live_session_v1()`.
   - If `account.epoch <> epoch` -> `'epoch-mismatch'`.
3. **Request-ID Idempotency (`tu_ops_v1`)**:
   - `op_key := 'repeat-scope-' || request_id`.
   - `SELECT * INTO prior FROM flowme_private.tu_ops_v1 WHERE owner_id = actor AND op_id = op_key;`
   - If `found`:
     - Compare canonical payload `prior.payload = req_canonical` and `prior.epoch = account.epoch`.
     - Mismatch -> return `{"ok":false,"reason":"idempotency-conflict"}`.
     - Match -> return stored summary response with `"replay": true` (and optional `changed` page from `cursor`), touching zero rows and advancing `seq` by 0.
4. **Load & Validate Source Repeat `R1`**:
   - Lock `R1` (`SELECT * FROM flowme_private.tu_repeats_v1 WHERE owner_id = actor AND id = repeat_id FOR UPDATE`).
   - Reject `'missing'` if absent or `R1.deleted_at is not null`.
   - Reject `'shape'` if `R1.rule->'period_only' = 'true'::jsonb` (week/month period-only rules have no time).
   - Reject `'exists'` if `R1.seq > base_seq AND R1.groups#>>'{change,d}' IS DISTINCT FROM device_id` (concurrent edit from another device).
   - Reject `'exists'` if `new_repeat_id` already exists in `tu_repeats_v1` for `actor`.
   - Reject `'limit'` if active rule count (`live tu_repeats_v1` + unprojected live `tu_anchor_series_v1` if table exists) >= 5,000.
   - Reject `'date'` if `day < R1.start_date` or (`R1.stopped_on is not null and day >= R1.stopped_on`).
5. **Determine `effective_split_day` (`S`) from Live DB State**:
   - Inspect live occurrence for `day` on `R1` (and, if `R1` has no live row on `day` and `R1.prev_repeat_id is not null`, the latest live row on `day` along `R1`'s `prev_repeat_id` ancestor chain, matching `repeatHistory.owner`).
   - **Branch 1 — `day` is already `status = 'done'`**:
     - `day_was_done := true`.
     - Compute `S := flowme_private.tu_repeat_next_day_v1(actor, R1, day + 1)`.
     - If `S is null` (no scheduled occurrence strictly after `day`), reject with `'no-future'` (recorded in `tu_ops_v1`? No — return `{ok: true, value: {result: 'rejected', reason: 'date'}}` or `{ok: false, reason: 'no-future'}` consistently; see §5).
     - Notice `S > day`, so `S - 1 >= day`: `R1` keeps `day` inside its own active date span, and `day`'s done occurrence + `done_on` + `recordNote` remain completely untouched on `R1`!
   - **Branch 2 — `day` is NOT `done`** (`virtual`, `open`, `skipped`, or `detached`):
     - `day_was_done := false`.
     - Verify `day` is scheduled on `R1` via `flowme_private.tu_alarm_day_check_v1(actor, r1_json, day, live_occ_exists)` (matches `tu_matches_stage3`, including interval rules, lunar rules, multi-month yearly, 5th weekday, and `count` bounds!). Reject `'date'` if false.
     - If `occBaseSeq` was supplied and a live `open` row on `day` has `occ.seq > occBaseSeq AND occ.device_id IS DISTINCT FROM device_id` AND its `time` differs from `R1.time`, reject `'exists'` (prevents silently overwriting another device's concurrent `'이번만'` time edit on `day`).
     - `S := day`.
   - Final bounds on `S`:
     - Reject `'date'` if `S <= date '0001-01-01'` or `(R1.stopped_on is not null and S >= R1.stopped_on)` or `(R1.ends->>'kind' = 'until' and S > (R1.ends->>'date')::date)`.
6. **No-Op Detection**:
   - Normalize `new_time_val := new_time::time` (or `null`).
   - Check if `to_char(R1."time",'HH24:MI') IS NOT DISTINCT FROM to_char(new_time_val,'HH24:MI')`:
     - If `day_was_done` OR (`S` has no live `open` occurrence whose `to_char("time",'HH24:MI')` differs from `to_char(new_time_val,'HH24:MI')`):
       - Insert `'noop'` receipt into `tu_ops_v1` (without consuming `seq`) and return `{ok: true, value: {result: 'noop', effectiveSplitDay: S, ...}}`.
7. **Compute `new_ends` for `R2`**:
   - `ends.kind = 'none'` -> `{"kind":"none"}`.
   - `ends.kind = 'until'` -> `R1.ends` (verified `date >= S`).
   - `ends.kind = 'count'` -> `remaining := flowme_private.tu_repeat_remaining_count_v1(actor, R1, S)`.
     - If `remaining <= 0` -> reject `'date'` (`no-future`).
     - Else `jsonb_build_object('kind', 'count', 'count', remaining)`.
8. **End Old Series `R1` (`seq = ++current_seq`)**:
   - Snapshot `r1_before`.
   - `UPDATE tu_repeats_v1 SET ends = jsonb_build_object('kind','until','date', (S - 1)::text), stopped_on = S, groups = jsonb_build_object('change', mark), seq = current_seq, updated_at = ts WHERE owner_id = actor AND id = R1.id;`
   - Record `r1_after_seq := current_seq`.
9. **Create New Series `R2` (`seq = ++current_seq`)**:
   - `INSERT INTO tu_repeats_v1` copying `folder_id, title, memo, checklist, rule, notify_off, origin, goal, own_values` from `R1`, with `id = new_repeat_id`, `"time" = new_time_val`, `start_date = S`, `ends = new_ends`, `stopped_on = null`, `prev_repeat_id = R1.id`, `ext = '{}'::jsonb`, `groups = jsonb_build_object('change', mark)`, `seq = current_seq`, `created_at = ts`, `updated_at = ts`, `deleted_at = null`.
   - Record `r2_after_seq := current_seq`.
10. **Carry Over Occurrences Dated `D >= S`**:
    - Collect candidate live rows from `tu_occurrences_v1` for `owner_id = actor`, `day >= S`, `deleted_at is null`, where `repeat_id = R1.id` OR `repeat_id` is in `R1`'s `prev_repeat_id` ancestor chain (picking one winner per day: `R1` first, otherwise highest `seq`, `updated_at`, deepest split — healing any pre-existing legacy orphaned rows!). Order deterministically by `day ASC`.
    - For each winner `(src_repeat_id, D, occ)`:
      - Check if **time-only exception on the split day itself**:
        `D = S AND occ.status = 'open' AND occ.percent = 0 AND occ.amount IS NULL AND occ.started_at IS NULL AND occ.done_kind IS NULL AND occ.done_on IS NULL AND coalesce(jsonb_array_length(occ.done_item_ids), 0) = 0 AND coalesce((occ.ext->>'recVer')::bigint, occ.seq) = 0 AND occ.title_snapshot = R1.title AND nullif(btrim(occ.memo, ws), '') IS NOT DISTINCT FROM nullif(btrim(R1.memo, ws), '') AND NOT coalesce(jsonb_typeof(occ.ext->'own_values') = 'object' AND occ.ext->'own_values' <> '{}'::jsonb, false) AND NOT coalesce(occ.ext->'notify_off' = 'true'::jsonb, false) AND NOT EXISTS (live tu_record_notes_v1 for (repeat, src_repeat_id, S))`.
      - **If time-only on `D = S`**:
        - Snapshot `occ` (with its prior logical version `prior_ver`).
        - Tombstone `(src_repeat_id, S)`: `UPDATE tu_occurrences_v1 SET deleted_at = ts, seq = ++current_seq, updated_at = ts ...`
        - Do NOT insert a row on `R2` (`R2`'s virtual round on `S` uses `new_time_val` cleanly, with no amber `'이번만'` tag).
      - **Otherwise (all other `D >= S` rows)**:
        - Compute `carried_time`:
          - If `occ.status IN ('done', 'skipped', 'detached')`: `occ."time"` (unchanged!).
          - Else if `D = S`: `new_time_val` (the user explicitly applied `new_time` starting from `S`).
          - Else (`occ.status = 'open'` and `D > S`):
            - If `to_char(occ."time",'HH24:MI') IS DISTINCT FROM to_char(R1."time",'HH24:MI')`: `occ."time"` (explicit `'이번만'` time exception preserved!).
            - Else: `new_time_val` (row had only non-time exceptions such as memo/title/checklist/progress -> inherits new series time!).
        - Build `carried_ext := (coalesce(occ.ext, '{}'::jsonb) - 'version')`:
          - Set `recVer` to `current_seq_for_r2` if `occ` holds a record, else `0`.
        - Insert `(R2.id, D)` with `carried_time`, `carried_ext`, all other fields preserved (`status`, `percent`, `title_snapshot`, `done_on`, `done_item_ids`, `detached_task_id`, `memo`, `amount`, `started_at`, `done_kind`, `at_ms`, `device_id`), `seq = ++current_seq`, `deleted_at = null`.
        - Tombstone `(src_repeat_id, D)` (`deleted_at = ts`, `seq = ++current_seq`).
        - Record both `tombstoned` (`before`, `prior_ver`, `after_seq`) and `created` (`repeat_id = R2.id, day = D, after_seq`) in the undo receipt.
        - **If `occ.status = 'detached'` and `occ.detached_task_id is not null`**:
          - Check `tu_tasks_v1` (`owner_id = actor AND id = occ.detached_task_id AND deleted_at IS NULL AND repeat_from = jsonb_build_object('repeat_id', src_repeat_id, 'day', D::text)`).
          - If found: update `repeat_from = jsonb_build_object('repeat_id', R2.id, 'day', D::text)`, `seq = ++current_seq`, `updated_at = ts`, and record `{taskId, fromRepeatId: src_repeat_id, toRepeatId: R2.id, day: D, afterSeq: current_seq}` in the undo receipt!
    - Also tombstone any remaining duplicate lower-priority ancestor live occurrences on `D >= S` (if multiple legacy splits had left rows on the same day) so no stale row can ever win lineage lookup later.
11. **Carry Over Live `tu_record_notes_v1` Dated `D >= S`**:
    - For each live note `(owner_id = actor, target_type = 'repeat', target_id IN (R1 + carried ancestors), day >= S, deleted_at IS NULL)` (one winner per day):
      - Insert `(actor, 'repeat', R2.id, D, note.fields, note.version, note.at_ms, note.device_id, ++current_seq, ts, ts, null)`.
      - Tombstone source note: `UPDATE tu_record_notes_v1 SET fields = '{}'::jsonb, version = null, deleted_at = ts, seq = ++current_seq, updated_at = ts` (maintains wire invariant `(deleted_at is not null) = (fields = '{}')`).
      - Record `before` (`sourceRepeatId, day, fields, version, at_ms, device_id`) and both `after_seq` values in the undo receipt.
12. **Carry Over Live `tu_time_blocks_v1` (Future-Proofing)**:
    - If any live `tu_time_blocks_v1` rows exist with `target_type = 'repeat' AND target_id = R1.id AND day >= S AND deleted_at IS NULL`:
      - Update `target_id = R2.id`, `seq = ++current_seq`, `updated_at = ts`, recording `{id, fromRepeatId: R1.id, toRepeatId: R2.id, afterSeq}` in undo receipt.
13. **Update Live `tu_anchor_series_v1` (If Installed)**:
    - If `to_regclass('flowme_private.tu_anchor_series_v1') is not null`:
      - For any live `tu_anchor_series_v1` with `owner_id = actor AND projection_id = R1.id AND deleted_at IS NULL`:
        - Snapshot `before` (`projection_id`, `definition`, `ext`).
        - Update `projection_id = R2.id`, `definition = case when new_time_val is null then definition - 'time' else jsonb_set(definition, '{time}', to_jsonb(to_char(new_time_val, 'HH24:MI')), true) end`, append `R1.id` to `ext.past`, `seq = ++current_seq`, `updated_at = ts`.
        - Record in undo receipt.
14. **Commit Receipt & Account Cursor**:
    - Update `tu_accounts_v1 SET seq = current_seq, updated_at = ts WHERE owner_id = actor`.
    - Insert receipt into `tu_ops_v1` (`op_id = op_key`, `cmd_id = op_key`, `batch_id = op_key`, `epoch = account.epoch`, `seq = current_seq`, `device_id = device_id`, `kind = 'repeat.split.scope'`, `entity_id = R1.id`, `payload = req_canonical`, `result = 'applied'`, `effect = receipt_effect`).
    - Return `{ok: true, value: {result: 'applied', replay: false, epoch, seq, oldRepeatId, newRepeatId, effectiveSplitDay: S, dayWasDone, carriedCount, relinkedTasksCount, carriedNotesCount, changed, pullNeeded}}`.

---

## 3. Edge Cases Analysis

### 3.1 Done Today (`status = 'done'` on tapped day)
- Example (`r7-repeat-scope.html` case `done`): Today (`12/09`) walk was finished at `08:30` with `done_on = '2026-12-09'` and note `'6,200걸음'`. User taps `08:30` -> selects **이번부터** -> picks `19:00`.
- `day_was_done = true` -> `effectiveSplitDay = next_day = '2026-12-10'`.
- `R1` ends on `'2026-12-09'` (`ends = {kind:'until', date:'2026-12-09'}`, `stopped_on = '2026-12-10'`).
- `occ(R1, 12/09)` and `note(repeat, R1, 12/09)` are **never touched**: `status = 'done'`, `done_on = '2026-12-09'`, `time = '08:30'`, note `'6,200걸음'` stay intact on `R1`.
- `R2` starts on `'2026-12-10'` with `time = '19:00'`.
- If `12/09` was the final occurrence of a `until` or `count` series, `next_day` is `null` -> no split occurs (UI disables time chips and shows `'앞으로 바꿀 날이 없어요.'`; server rejects `'date'`).
- If a **future** day `D > S` was already marked `done` in advance, it is carried over to `occ(R2, D)` keeping `status = 'done'`, its original `done_on`, its original `time`, and its `recordNote`, and tombstoned on `R1`.

### 3.2 Moved (Detached) Occurrence
- **Before split day (`D < S`)**: `occ(R1, D, status='detached', detached_task_id=T0)` and `T0.repeat_from = {repeat_id: R1, day: D}` stay untouched on `R1`.
- **On or after split day (`D >= S`)**:
  - `occ(R1, D, status='detached', detached_task_id=T1)` is copied to `occ(R2, D, status='detached', detached_task_id=T1)` and tombstoned on `R1`.
  - `T1.repeat_from` is updated to `{repeat_id: R2, day: D}` (if `T1` is live).
  - Result: `projectRepeats` on `today < D`, `today = D`, and `today > D` all see `occ(R2, D).status === 'detached'` and suppress `D`. **The moved occurrence never reappears on its original day.**
  - Note: Detaching a `done` occurrence is still disallowed in UI and never invoked by `이번부터` (time split never detaches any occurrence).

### 3.3 Exception on the Split Day (`D = S`) & Future Exceptions (`D > S`)
- **On `D = S` (when not done)**:
  - User explicitly asked for `newTime` starting from `S`.
  - If `occ(R1, S)` held **only** a previous `'이번만'` time override (e.g. `10:00` instead of `08:30`, no memo/title/checklist/progress/note): `occ(R1, S)` is tombstoned and NO row is created on `R2`, so `S` displays `newTime` without a stale `'이번만'` badge.
  - If `occ(R1, S)` also held non-time data (partial progress `percent/amount/started_at/done_item_ids`, custom `title_snapshot`, `'이번만'` `memo`, `own_values`, `ext.notify_off`, or a `recordNote`): it is carried over to `occ(R2, S)` with `time = newTime` and all non-time fields intact, and `occ(R1, S)` is tombstoned.
- **On `D > S`**:
  - `status = 'open'` with explicit `'이번만'` time (`occ.time != R1.time`): carried to `occ(R2, D)` **keeping `occ.time`** (matches `r7-repeat-scope.html`: "따로 바꾼 날은 그대로 둬요").
  - `status = 'open'` with only non-time exceptions (`occ.time == R1.time`, e.g., `'이번만'` memo or title): carried to `occ(R2, D)` with `time = newTime`, so its memo/title stay intact AND it gets the new series time.
  - `status = 'skipped'` (single skip or `pauseSeries` range): carried to `occ(R2, D)` keeping `status = 'skipped'` so paused/skipped future days stay skipped.
  - `status = 'done'`: carried to `occ(R2, D)` keeping `status = 'done'`, `done_on`, `time`, and records.

### 3.4 End Date (`until`), Count (`count`), Start Day, & Interval Series
- **Splitting on `R1.start_date` (`S = R1.start_date`)**:
  - `R1.ends` becomes `{kind: 'until', date: S - 1}` and `R1.stopped_on = S`. Both `engine.ts` (`lastAllowed`) and `tu_alarm_day_check_v1` yield 0 scheduled days for `R1`, matching existing `repeat.split`. Guard `S > '0001-01-01'`.
- **`ends = {kind: 'until', date: E}`**:
  - Reject if `S > E`. Otherwise `R2.ends = {kind: 'until', date: E}`.
- **`ends = {kind: 'count', count: N}`**:
  - Standard rules (daily, weekdays, weekly, monthly `month_day`/`nth` incl. 5th weekday, yearly incl. multi-month `months` & `calendar: 'lunar'`): count exact scheduled occurrences of `R1` in `[R1.start_date, S - 1]`. `remaining = N - elapsed`. If `remaining <= 0`, reject `'date'`; else `R2.ends = {kind: 'count', count: remaining}`.
  - Completion-anchored `interval` rules (`rule.interval` without `from: 'plan'`): count `done` occurrences on `R1` in `[R1.start_date, S - 1]`, advance anchor via `intervalSchedule` using completions `< S`, count any scheduled occurrences in `[anchor_next, S - 1]`, subtract both from `N`.
- **`period_only` (`매주 안에` / `매달 안에`)**:
  - Has no time; UI does not open the time sheet and server rejects `'shape'`.

### 3.5 Alarms (`tu_alarm_rounds_v1` & `tu_alarm_log_v1`)
- **No changes required to `tu_alarm_rounds_v1` or `tu_alarm_log_v1`**:
  - Days `< S`: still owned by `R1` at `R1.time` (plus any `< S` exceptions).
  - Days `>= S`: `R1` is stopped (`p_day >= R1.stopped_on`), `R2` is active (`R2.start_date <= p_day`).
  - Carried-over `detached`, `skipped`, and `done` rows live on `R2`, so `tu_alarm_rounds_v1` excludes them (`h.status = 'open'` fails) -> **zero ghost alarms**.
  - Carried-over `'이번만'` time overrides live on `R2`, so `tu_alarm_rounds_v1` returns `h."time"` -> **exception alarms ring at their overridden time**.
  - Unmodified future days (and `S` itself) return `R2."time"` (`newTime`). If `newTime IS NULL`, N2 timed alarm skips it and N1 morning summary lists it untimed.
  - Any alarm already queued/leased in `tu_alarm_log_v1` under `(item_key = R1, round_day >= S)` fails `sending`'s live re-check against `tu_alarm_rounds_v1` and closes as `'gone'`, while `(item_key = R2, start_min = newTime)` queues fresh.
  - `R1.notify_off` is inherited by `R2`; per-occurrence `ext.notify_off` is preserved on carried rows.

### 3.6 Concurrent Device Edits
- Account row is locked `FOR UPDATE`, serializing against `tu_apply_v1/v2` and `tu_flow_publish_v1/v2`.
- `R1.seq > baseSeq` from another device -> rejected `'exists'` (client refreshes and shows conflict notice).
- Another device marked `day` as `done` while sheet was open -> server reads live `done` row under lock and automatically advances `S` to `next_day`, preserving the remote completion and returning the real `effectiveSplitDay` to the client.
- Another device added future completions, skips, detaches, or `'이번만'` edits on `D > S` -> server queries live rows under lock and carries all of them over to `R2` atomically.

---

## 4. Matching Undo RPC (`flowme_private.tu_repeat_split_scope_undo_v1`)

### 4.1 Preconditions & Conflict Safety (`kept-other`)
1. Authenticate (`auth.uid()`, `live_session_v1()`), verify HMAC proof (`actor || '\nflowme-tu-repeat-scope-undo/1\n' || request_text`), lock `tu_accounts_v1 FOR UPDATE`, check `state = 'moved'` and `epoch`.
2. Idempotency via `tu_ops_v1` (`op_id = 'repeat-scope-undo-' || request_id`).
3. Lookup original split receipt `orig` in `tu_ops_v1` where `owner_id = actor AND op_id = 'repeat-scope-' || undo_request_id AND kind = 'repeat.split.scope' AND device_id = device_id AND epoch = account.epoch AND result = 'applied'`.
   - Not found or `orig.effect ? 'undone_by'` -> reject `'undo-missing'`.
   - `orig.server_at < flowme_private.tu_undo_floor_v1()` -> return `'kept-other'`.
4. **All-or-nothing staleness check** (any mismatch returns `result: 'kept-other'` with zero rows modified):
   - `R1` exists and `R1.seq = receipt.r1_after_seq`.
   - `R2` exists and `R2.seq = receipt.r2_after_seq`.
   - No live `tu_occurrences_v1` row on `R2` outside `receipt.created_occurrences`, and every row in `receipt.created_occurrences` still has `seq = item.after_seq`.
   - No live `tu_record_notes_v1` row on `(repeat, R2, *)` outside `receipt.carried_notes`, and every row in `receipt.carried_notes` still has `seq = item.after_seq`.
   - No live `tu_time_blocks_v1` row on `(repeat, R2, *)` outside `receipt.moved_blocks`, and every row in `receipt.moved_blocks` still has `seq = item.after_seq`.
   - Every row in `receipt.tombstoned_occurrences` still has `seq = item.after_seq`.
   - Every row in `receipt.updated_anchor_series` still has `seq = item.after_seq`.

### 4.2 Atomic Restoration
1. Soft-delete `R2` (`deleted_at = ts`, `seq = ++current_seq`).
2. Soft-delete every carried `occ(R2, D)` (`deleted_at = ts`, `seq = ++current_seq`).
3. Restore every tombstoned `occ(src, D)` from its saved `before` snapshot (`deleted_at = null`, `seq = ++current_seq`), setting `ext = (before_ext - 'version') || jsonb_build_object('version', jsonb_build_object('s', before_ver, 'row', current_seq))` so `tu_occ_record_version_v1` preserves the exact original `recVer` and prior `version`.
4. For each relinked task in `receipt.relinked_tasks`: if `tu_tasks_v1` row still has `repeat_from = {"repeat_id": R2, "day": D}`, restore `repeat_from = {"repeat_id": src, "day": D}` (`seq = ++current_seq`).
5. For each carried note in `receipt.carried_notes`: tombstone `(repeat, R2, D)` (`fields = '{}'::jsonb, version = null, deleted_at = ts, seq = ++current_seq`) and restore `(repeat, src, D)` with its saved `fields, version, at_ms, device_id, deleted_at = null, seq = ++current_seq`.
6. Restore any moved `tu_time_blocks_v1` (`target_id = R1.id`) and updated `tu_anchor_series_v1` (`projection_id`, `definition`, `ext`) from `before`.
7. Restore `R1` (`ends`, `stopped_on`, `groups` from `receipt.r1_before`, `seq = ++current_seq`).
8. Mark `orig.effect = orig.effect || jsonb_build_object('undone_by', undo_op_key)`, update `tu_accounts_v1.seq = current_seq`, record undo receipt in `tu_ops_v1`, and return `{ok: true, value: {result: 'applied', replay: false, epoch, seq, restoredRepeatId: R1.id, removedRepeatId: R2.id, changed, pullNeeded}}`.

---

## 5. What the Client Sends (Wire Contract & Rollout)

### 5.1 Split Request Payload (`POST /api/alpha/tasks/repeat-scope` -> `public.flowme_tu_repeat_split_scope_v1`)

```json
{
  "schema": "flowme-tu-repeat-scope/1",
  "epoch": 1,
  "deviceId": "device-<uuid>",
  "requestId": "op-<uuid>",
  "repeatId": "repeat-<uuid>",
  "newRepeatId": "repeat-<uuid>",
  "baseSeq": 42,
  "occBaseSeq": 0,
  "day": "2026-12-09",
  "newTime": "09:30",
  "cursor": 42,
  "clientAt": 1797200000000
}
```

Response (`ok: true`):
```json
{
  "ok": true,
  "value": {
    "result": "applied",
    "replay": false,
    "epoch": 1,
    "seq": 46,
    "oldRepeatId": "repeat-...",
    "newRepeatId": "repeat-...",
    "effectiveSplitDay": "2026-12-09",
    "dayWasDone": false,
    "carriedCount": 1,
    "relinkedTasksCount": 1,
    "carriedNotesCount": 0,
    "changed": { "tasks": [...], "folders": [], "dayRecords": [], "repeats": [...], "occurrences": [...] },
    "pullNeeded": false,
    "conflicts": []
  }
}
```

### 5.2 Undo Request Payload (`POST /api/alpha/tasks/repeat-scope` -> `public.flowme_tu_repeat_split_scope_undo_v1`)

```json
{
  "schema": "flowme-tu-repeat-scope-undo/1",
  "epoch": 1,
  "deviceId": "device-<uuid>",
  "requestId": "op-<uuid>",
  "undoRequestId": "op-<original-split-request-id>",
  "cursor": 46,
  "clientAt": 1797200005000
}
```

Response (`ok: true`):
```json
{
  "ok": true,
  "value": {
    "result": "applied",
    "replay": false,
    "epoch": 1,
    "seq": 50,
    "restoredRepeatId": "repeat-...",
    "removedRepeatId": "repeat-...",
    "changed": { ... },
    "pullNeeded": false,
    "conflicts": []
  }
}
```
When another device modified `R1`, `R2`, or a carried row after the split, `value.result` is `"kept-other"` and zero rows change.

### 5.3 Feature Flag & Client Behavior (`REPEAT_SCOPE`)
- Flag: `REPEAT_SCOPE` in `lib/flow/task-unit/repeat/scope-flag.ts` (`process.env.NEXT_PUBLIC_REPEAT_SCOPE === 'on'`), **default `false` (OFF)**.
- **When OFF**: `RepeatRowV4`'s repeat time sheet (`modal === 'when'`) renders the exact existing `<WhenSheet>` with zero DOM or behavioral changes.
- **When ON**:
  - Top of `<WhenSheet>` shows the segmented scope control `[이번만 | 이번부터]` (default `'one'`), live `aria-live="polite"` effect description, and the 7-day week preview strip (`.hit` blue highlight on days that will change, `✓` on completed days) matching `r7-repeat-scope.html`.
  - Under `'이번만'`: dates section remains visible; picking a time calls the existing single-occurrence `occ.put` path (`commitTimePick`).
  - Under `'이번부터'`: dates section is hidden; time chips reflect `series.time` (disabled if no future occurrences remain); picking a time plans via `planRepeatScopeSplit(...)` and submits the atomic split RPC with `requestId` + undo toast wired to the undo RPC.
- **Zero changes to existing SQL functions**: All new SQL lives in new functions only (see `SQL-DRAFT.sql`). Older apps continue to sync seamlessly via `tu_pull_v1`/`tu_pull_v2` because the RPC writes only standard rows in existing tables with monotonic `seq`.
