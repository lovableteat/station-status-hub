begin;
set local lock_timeout = '5s';

-- Only the material-requests viewers/editors who can already read/write the
-- board's private files can read/append these immutable result pages.
create table workspace.bom_compare_snapshot_pages (
  board_id text not null check (length(board_id) between 1 and 400),
  mode text not null check (mode in ('orcad-nv', '69-nv', '69-69')),
  run_id text not null check (length(run_id) between 1 and 128),
  revision text not null check (revision ~ '^[0-9a-f]{16,64}$'),
  page_index integer not null,
  page_count integer not null check (page_count > 0),
  info jsonb,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  item_count integer generated always as (jsonb_array_length(items)) stored,
  saved_at timestamptz not null default now(),
  saved_by uuid not null default workspace.current_system_user_id(),
  primary key (board_id, mode, run_id, revision, page_index),
  check (page_index >= 0 and page_index < page_count),
  check (case when page_index = 0 then coalesce(
    jsonb_typeof(info) = 'object' and length(info->>'boardName') > 0
    and (info->>'runNumber')::integer > 0
    and info->'summary'->>'mode' = mode
    and (info->'summary'->>'groups')::integer >= 0, false)
    else info is null end)
);
alter table workspace.bom_compare_snapshot_pages enable row level security;
revoke all on workspace.bom_compare_snapshot_pages from public, anon, authenticated;
grant select on workspace.bom_compare_snapshot_pages to authenticated;
grant insert (board_id, mode, run_id, revision, page_index, page_count, info, items)
  on workspace.bom_compare_snapshot_pages to authenticated;
grant all on workspace.bom_compare_snapshot_pages to service_role;
create policy bom_compare_pages_read on workspace.bom_compare_snapshot_pages
  for select to authenticated using ((select workspace.current_user_can_workspace('material-requests','view')));
create policy bom_compare_pages_save on workspace.bom_compare_snapshot_pages
  for insert to authenticated with check ((select workspace.current_user_can_workspace('material-requests','edit')));

-- A failed upload never replaces a complete comparison. The primary key and
-- bounds guarantee contiguous pages once the agreed number has arrived.
create view workspace.bom_compare_runs with (security_invoker = true) as
select p.board_id, p.mode, p.run_id, p.revision, p.info->>'boardName' as board_name,
       (p.info->>'runNumber')::integer as run_number, p.info->>'comparedAt' as compared_at,
       p.info->>'ownName' as own_name, p.info->>'nvName' as nv_name,
       p.info->'summary' as summary, p.info->'layout' as layout, p.info->>'source' as source,
       complete.saved_at
from workspace.bom_compare_snapshot_pages p
join (
  select board_id, mode, run_id, revision, max(saved_at) as saved_at, sum(item_count) as total
  from workspace.bom_compare_snapshot_pages
  group by board_id, mode, run_id, revision
  having min(page_count) = max(page_count) and count(*) = max(page_count)
) complete using (board_id, mode, run_id, revision)
where p.page_index = 0 and complete.total = (p.info->'summary'->>'groups')::integer;

-- Filter by board/mode/run first. One group can cover multiple Ref Des.
create view workspace.bom_compare_details with (security_invoker = true) as
select r.board_id, r.board_name, r.mode, r.run_id, r.run_number, r.revision, r.saved_at,
       g.item->'refs' as refs, g.item->>'verdict' as verdict, g.item->>'label' as label,
       g.item->>'reason' as reason, g.item as detail
from workspace.bom_compare_runs r
join workspace.bom_compare_snapshot_pages p using (board_id, mode, run_id, revision)
cross join lateral jsonb_array_elements(p.items) g(item);
revoke all on workspace.bom_compare_runs, workspace.bom_compare_details from public, anon, authenticated;
grant select on workspace.bom_compare_runs, workspace.bom_compare_details to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
