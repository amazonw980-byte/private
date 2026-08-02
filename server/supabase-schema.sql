-- Run this in the Supabase SQL editor when you connect a project.
-- Storage: create a public (or authenticated) bucket named candidate-documents.

create table if not exists candidates (
  id               bigserial primary key,
  phone            text unique,
  email            text unique,
  name             text,
  age              integer,
  degree_year      text,
  target_country   text,
  work_experience  text,
  profession       text,
  resume_url       text,
  marksheet_url    text,
  phone_verified   boolean default false,
  email_verified   boolean default false,
  created_at       timestamptz default now(),
  updated_at       timestamptz default now()
);

create table if not exists eligibility_reports (
  id            bigserial primary key,
  candidate_id  bigint,
  phone         text,
  email         text,
  report_json   jsonb not null,
  created_at    timestamptz default now()
);
