-- Optional operator observation after separate approval. Reads only relation statistics.
begin read only;
select statement_timestamp() as observed_at,
       s.n_live_tup as estimated_rows,
       pg_catalog.pg_total_relation_size(s.relid) as table_and_index_bytes
  from pg_catalog.pg_stat_user_tables as s
 where s.schemaname = 'flowme_private' and s.relname = 'tu_ops_v1';
rollback;
