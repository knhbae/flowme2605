-- Separate reversal of the stage-7 FK, without deleting a row.
begin;
set local lock_timeout='3s';
alter table flowme_private.tu_accounts_v1 drop constraint if exists tu_accounts_auth_owner_stage7;
commit;
