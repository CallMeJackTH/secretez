alter table public.career_assessments
  add column if not exists cipher_stage integer not null default 0;

alter table public.career_assessments
  drop constraint if exists career_assessments_cipher_stage_check;

alter table public.career_assessments
  add constraint career_assessments_cipher_stage_check
  check (cipher_stage between 0 and 6);
