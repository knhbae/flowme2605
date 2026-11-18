-- Separate approval for a lock/constraint on auth.users. Existing foreign keys and data are untouched.
begin;
set local lock_timeout='3s';
lock table auth.users,flowme_private.tu_accounts_v1 in share row exclusive mode;
do $orphans$ declare missing bigint;begin
 select count(*) into missing from flowme_private.tu_accounts_v1 a left join auth.users u on u.id=a.owner_id where u.id is null;
 if missing<>0 then raise exception 'unregistered TU owner count %',missing;end if;
end;$orphans$;
alter table flowme_private.tu_accounts_v1 add constraint tu_accounts_auth_owner_stage7 foreign key(owner_id) references auth.users(id) on delete no action not valid;
alter table flowme_private.tu_accounts_v1 validate constraint tu_accounts_auth_owner_stage7;
commit;
