alter table public.organizations
  add column if not exists pdf_filename_template text;

comment on column public.organizations.pdf_filename_template is
  'Optional finalized-report PDF filename pattern. Tokens: {property}, {unitType}, {periodStart}, {periodEnd}, {version}, {reportId}, {mode}.';