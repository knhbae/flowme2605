"""Run on a fresh local C1 clone named tu_notes_lifecycle with no v2 installed."""
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NAME = '20261127100000_flowme_tu_record_notes_v2'
APPLY, ROLLBACK, VERIFY = [
    (ROOT / 'supabase' / folder / (NAME + suffix)).read_text(encoding='utf-8')
    for folder, suffix in [('migrations', '.sql'), ('rollback', '.sql'), ('operator', '_verify.sql')]
]
OWNER = 'adb20000-0000-4000-8000-000000000001'
PSQL = Path(r'D:\flowme-tools\pgsql-17.11\pgsql\bin\psql.exe')
ARGS = [PSQL, '-XwqAt', '-h', '127.0.0.1', '-p', '3117', '-U', 'postgres',
        '-d', 'tu_notes_lifecycle', '-v', 'ON_ERROR_STOP=1']
ENV = {k: v for k, v in os.environ.items() if not k.upper().startswith('PG')}
ENV.update(PGCLIENTENCODING='UTF8', PGCONNECT_TIMEOUT='5')
GUARD = """do $$ begin if inet_server_addr()<>'127.0.0.1' or inet_server_port()<>3117
    or current_database()<>'tu_notes_lifecycle' then raise exception 'wrong fixture'; end if; end $$;"""
def sql(statement, expect_drift=False):
    proc = subprocess.run(ARGS, input=GUARD+'\n'+statement, env=ENV, text=True, encoding='utf-8',
                          capture_output=True, timeout=90)
    if expect_drift:
        return proc.returncode != 0 and 'BASE_CHANGED' in proc.stderr
    if proc.returncode:
        raise RuntimeError(proc.stderr)
    return proc.stdout.strip()

def insert_occurrences(count=1, days=1, deleted=False):
    stamp = "now()-interval '1 day'" if deleted else 'null'
    return f"""insert into flowme_private.tu_occurrences_v1
        (owner_id,repeat_id,day,status,percent,title_snapshot,done_item_ids,at_ms,device_id,seq,ext,deleted_at)
        select '{OWNER}','repeat-'||i,date '2026-01-01'+d,'done',100,'history','[]',1,'device-test',1,
        '{{"rec_values":{{"note":"지난 기록"}}}}',{stamp}
        from generate_series(1,{count}) i, generate_series(0,{days-1}) d;"""

def repeats(count=1):
    return f"""insert into flowme_private.tu_repeats_v1
        (owner_id,id,title,checklist,rule,start_date,ends,notify_off,seq,deleted_at)
        select '{OWNER}','repeat-'||i,'template','[]','{{"freq":"daily"}}','2026-01-01',
        '{{"kind":"none"}}',false,1,now()-interval '31 days' from generate_series(1,{count}) i;"""

def notes(count=1, days=1):
    return f"""insert into flowme_private.tu_record_notes_v1
        (owner_id,target_type,target_id,day,fields,version,seq,at_ms,device_id)
        select '{OWNER}','repeat','repeat-'||i,date '2026-01-01'+d,'{{"note":"독립 메모"}}','v',2,1,'device-test'
        from generate_series(1,{count}) i,generate_series(0,{days-1}) d;"""

account = f"""insert into auth.users(id) values ('{OWNER}');
insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) values ('{OWNER}','moved',1,2);"""
purge = f"""select set_config('request.jwt.claims','{{"sub":"{OWNER}"}}',true);
select flowme_private.tu_purge_stage3(3);"""
failures = []
def check(label, ok):
    print(label, 'PASS' if ok else 'FAIL', flush=True)
    if not ok:
        failures.append(label)

assert sql("select to_regclass('flowme_private.tu_record_notes_v1') is null") == 't'
sql(account + repeats() + insert_occurrences(deleted=True))
sql(APPLY)
# Previously deleted at installation, then re-recorded with a fresh extension object.
original = sql(f"""begin; update flowme_private.tu_repeats_v1 set deleted_at=null;
select set_config('request.jwt.claims','{{"sub":"{OWNER}"}}',true);
select flowme_private.tu_dispatch_stage3(
  '{{"kind":"occ.put","opId":"op-fixture","id":"repeat-1","day":"2026-01-01","at":10,"base":2,"value":{{"percent":35}}}}',
  '{{"d":"device-test","s":3,"t":10}}')->>'result';
select (deleted_at is null and percent=35 and not ext ? 'rec_values') from flowme_private.tu_occurrences_v1;
select coalesce((select fields->>'note' from flowme_private.tu_record_notes_v1),'(missing)'); rollback;""").splitlines()
check('8 pre-existing deleted occurrence survives re-record', original[-3:] == ['applied','t','지난 기록'])
sql(f"delete from flowme_private.tu_accounts_v1 where owner_id='{OWNER}';delete from auth.users where id='{OWNER}';")
count = "select count(*) from flowme_private.tu_record_notes_v1;"
result = sql('begin;'+account+repeats()+insert_occurrences()+notes(days=2)+purge+"""
select (select count(*) from flowme_private.tu_occurrences_v1)||'|'||
       (select string_agg(day||':'||(fields->>'note'),',') from flowme_private.tu_record_notes_v1);
""" + f"delete from flowme_private.tu_accounts_v1 where owner_id='{OWNER}';" + count + 'rollback;').splitlines()
check('1 trash preserves exactly the surviving occurrence note; account erases it', result[-2:] == ['1|2026-01-01:독립 메모','0'])

idx = sql("""select string_agg(pg_get_indexdef(indexrelid,2,true),',' order by pg_get_indexdef(indexrelid,2,true))
from pg_index where indrelid='flowme_private.tu_record_notes_v1'::regclass and indisvalid and indnkeyatts=2
and pg_get_indexdef(indexrelid,1,true)='owner_id' and pg_get_indexdef(indexrelid,2,true) in ('task_fk','repeat_fk');""")
check('7 both owner + parent indexes', idx == 'repeat_fk,task_fk')

for table, trigger in [('tu_day_records_v1','tu_keep_record_note'), ('tu_occurrences_v1','tu_keep_occurrence_note')]:
    relation = 'flowme_private.' + table
    definition = sql(f"select pg_get_triggerdef(oid) from pg_trigger where tgrelid='{relation}'::regclass and tgname='{trigger}'")
    alterations = {
        'disabled': f'alter table {relation} disable trigger {trigger};',
        'missing': f'drop trigger {trigger} on {relation};',
        'event': definition.replace('DELETE OR UPDATE OF deleted_at','DELETE')+';',
        'when': definition.replace("'rec_values'","'other_key'")+';',
        'function': "create function flowme_private.qa_other() returns trigger language plpgsql as $$ begin return old; end $$;"+
                    definition.replace('flowme_private.tu_keep_legacy_note_v2()', 'flowme_private.qa_other()')+';',
        'table': f'drop trigger {trigger} on {relation};'+definition.replace(relation, 'flowme_private.'+
                    ('tu_occurrences_v1' if table=='tu_day_records_v1' else 'tu_day_records_v1'))+';',
    }
    for kind, change in alterations.items():
        # Each guard runs against the same alteration inside a rolled-back transaction.
        if kind in ('event','when','function'):
            change = change.replace('CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER')
        for lane, body in [('apply', APPLY),('rollback', ROLLBACK),('verify', VERIFY)]:
            body = body.split('begin read only;' if lane=='verify' else 'begin;',1)[1].rsplit('rollback;' if lane=='verify' else 'commit;',1)[0]
            check(f'6 {trigger} {kind} {lane}', sql('begin;'+change+'\n'+body+'\nrollback;', expect_drift=True))
if failures:
    raise SystemExit(1)

# Repeat both operations on identical data. Roll back each measurement, including its setup.
seed = account + repeats(500) + insert_occurrences(500, 5) + notes(500, 10) + f"""
insert into flowme_private.tu_tasks_v1(owner_id,id,title,sort_key,seq,deleted_at)
select '{OWNER}','task-'||i,'task','A',1,now()-interval '31 days' from generate_series(1,500) i;
insert into flowme_private.tu_record_notes_v1(owner_id,target_type,target_id,day,fields,seq,at_ms,device_id)
select '{OWNER}','task','task-'||i,date '2026-01-01'+d,'{{"note":"일반 메모"}}',2,1,'device-test'
from generate_series(1,500) i,generate_series(0,9) d;
analyze flowme_private.tu_record_notes_v1;
"""
for label, operation, remaining in [
        ('trash', purge, 2500),
        ('account', f"delete from flowme_private.tu_accounts_v1 where owner_id='{OWNER}';", 0)]:
    result = sql('begin;'+seed+count+"create temp table started as select clock_timestamp() as t;"+operation+
                 "select round(extract(epoch from clock_timestamp()-t)*1000,2) from started;"+count+'rollback;').splitlines()
    assert result[0]=='10000' and int(result[-1])==remaining, result
    print(f'{label}: 1000 parents, 10000 notes, {result[-2]} ms, {remaining} notes remained')
