-- Phase 2A — report email audit log (forward-only).
-- Apply this file only when authorized. Do not reset the remote database.
-- Snapshot payloads stay immutable; this table only records send attempts.

create table if not exists public.report_email_sends (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  report_run_id uuid not null references public.report_runs (id) on delete cascade,
  report_snapshot_id uuid not null references public.report_snapshots (id) on delete restrict,
  sent_by uuid not null references auth.users (id) on delete restrict,
  recipients text[] not null,
  subject text not null,
  message_body text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed')),
  provider text,
  provider_message_id text,
  error_message text,
  attachment_path text,
  attachment_version integer,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  constraint report_email_sends_recipients_nonempty check (cardinality(recipients) > 0),
  constraint report_email_sends_subject_nonempty check (char_length(btrim(subject)) > 0)
);

create index if not exists report_email_sends_org_created_idx
  on public.report_email_sends (organization_id, created_at desc);

create index if not exists report_email_sends_report_idx
  on public.report_email_sends (report_run_id, created_at desc);

create index if not exists report_email_sends_snapshot_idx
  on public.report_email_sends (report_snapshot_id);

drop trigger if exists report_email_sends_set_updated_at on public.report_email_sends;
create trigger report_email_sends_set_updated_at
  before update on public.report_email_sends
  for each row execute function public.set_updated_at();

alter table public.report_email_sends enable row level security;

drop policy if exists report_email_sends_select on public.report_email_sends;
create policy report_email_sends_select
  on public.report_email_sends
  for select
  to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists report_email_sends_insert on public.report_email_sends;
create policy report_email_sends_insert
  on public.report_email_sends
  for insert
  to authenticated
  with check (
    public.is_org_member(organization_id)
    and sent_by = auth.uid()
  );

drop policy if exists report_email_sends_update on public.report_email_sends;
create policy report_email_sends_update
  on public.report_email_sends
  for update
  to authenticated
  using (public.is_org_member(organization_id))
  with check (
    public.is_org_member(organization_id)
    and sent_by = auth.uid()
  );

grant select, insert, update on public.report_email_sends to authenticated;
grant all on public.report_email_sends to service_role;

comment on table public.report_email_sends is
  'Phase 2A audit of report PDF email attempts. status sent only after the provider accepts the message.';

notify pgrst, 'reload schema';
