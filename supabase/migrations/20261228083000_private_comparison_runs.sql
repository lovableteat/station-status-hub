begin;
set local lock_timeout = '5s';

-- One result per execution, even when a board is rerun with the same two labels.
-- Only the review is editable. No original engineering files are stored here.
create table workspace.comparison_runs (
  owner_id uuid not null default workspace.current_system_user_id()
    references workspace.system_users(id) on delete cascade,
  run_code text not null check (run_code ~ '^r[a-z0-9]{2,14}$'),
  run_id uuid not null,
  project_name text not null,
  label_a text not null,
  label_b text not null,
  mode text not null check (mode in ('compare', 'single')),
  generated text not null,
  created_at timestamptz not null default now(),
  saved_at timestamptz not null check (isfinite(saved_at)),
  issue_count integer not null check (issue_count >= 0),
  partial boolean not null,
  files jsonb not null check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 999),
  reports_ready boolean not null default false,
  report jsonb not null check (jsonb_typeof(report) = 'object'),
  review jsonb not null check (jsonb_typeof(review) = 'object'),
  primary key (owner_id, run_code),
  unique (owner_id, run_id)
);
create index comparison_runs_owner_created_idx
  on workspace.comparison_runs (owner_id, created_at desc, run_code desc);

alter table workspace.comparison_runs enable row level security;
revoke all on workspace.comparison_runs from public, anon, authenticated;
grant select, insert, update on workspace.comparison_runs to authenticated;
grant all on workspace.comparison_runs to service_role;

-- Comparison uses the ai-chat module permission and the system user UUID.
create policy comparison_runs_read on workspace.comparison_runs for select to authenticated
  using (owner_id = (select workspace.current_system_user_id())
    and (select workspace.current_user_can_workspace('ai-chat', 'view')));
create policy comparison_runs_insert on workspace.comparison_runs for insert to authenticated
  with check (owner_id = (select workspace.current_system_user_id())
    and (select workspace.current_user_can_workspace('ai-chat', 'edit')));
create policy comparison_runs_update on workspace.comparison_runs for update to authenticated
  using (owner_id = (select workspace.current_system_user_id())
    and (select workspace.current_user_can_workspace('ai-chat', 'edit')))
  with check (owner_id = (select workspace.current_system_user_id())
    and (select workspace.current_user_can_workspace('ai-chat', 'edit')));

-- Upsert sends all insert columns in its UPDATE list. Compare values inside the
-- row lock so retries are safe and a short-code collision cannot replace a run.
create schema if not exists comparison_runs_private;
revoke all on schema comparison_runs_private from public, anon, authenticated;
create function comparison_runs_private.guard_run() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if row(new.owner_id, new.run_code, new.run_id) is distinct from
     row(old.owner_id, old.run_code, old.run_id) then
    raise exception '比對編號已由另一筆紀錄使用，原紀錄已保留。' using errcode = '23505';
  end if;
  if row(new.created_at, new.project_name, new.label_a, new.label_b, new.mode,
         new.generated, new.issue_count, new.partial, new.report, new.files) is distinct from
     row(old.created_at, old.project_name, old.label_a, old.label_b, old.mode,
         old.generated, old.issue_count, old.partial, old.report, old.files) then
    raise exception '原始比對結果與建立時間不可變更，請另存為新的比對紀錄。' using errcode = '22023';
  end if;
  if new.saved_at < old.saved_at
     or (new.saved_at = old.saved_at and new.review is distinct from old.review) then
    raise exception '雲端審查紀錄已更新，請重新開啟這筆比對後再儲存。' using errcode = '40001';
  end if;
  new.reports_ready := new.reports_ready or old.reports_ready;
  return new;
end;
$$;
revoke all on function comparison_runs_private.guard_run() from public, anon, authenticated;
create trigger comparison_runs_guard before update on workspace.comparison_runs
  for each row execute function comparison_runs_private.guard_run();

-- Generated PDFs and Excel workbooks only. Bind each immutable chunk to a
-- registered run owned by the same logged-in account.
insert into storage.buckets (id, name, public, file_size_limit)
values ('comparison-run-reports','comparison-run-reports',false,4194304);

create policy comparison_report_read on storage.objects for select to authenticated
using (bucket_id = 'comparison-run-reports'
  and (storage.foldername(name))[1] = (select workspace.current_system_user_id())::text
  and (select workspace.current_user_can_workspace('ai-chat','view')));

create policy comparison_report_insert on storage.objects for insert to authenticated
with check (bucket_id = 'comparison-run-reports'
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9]{1,3}/[0-9]{1,2}$'
  and (storage.foldername(name))[1] = (select workspace.current_system_user_id())::text
  and (select workspace.current_user_can_workspace('ai-chat','edit'))
  and exists (select 1 from workspace.comparison_runs r
    where r.owner_id = (select workspace.current_system_user_id())
      and r.run_id::text = (storage.foldername(objects.name))[2]));

notify pgrst, 'reload schema';
commit;
