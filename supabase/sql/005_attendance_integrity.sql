-- Candidate only. Deploy together with the new API and retire the old importer.
begin;
create schema if not exists private;
grant usage on schema private to service_role;

-- Older rows may have more than one timestamp per day. Never rewrite those rows.
-- Serialize all three writers per student, including increments and promotions.
create function private.credit_training(p_student uuid, p_at timestamptz, p_preview boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  day_sp date := (p_at at time zone 'America/Sao_Paulo')::date;
  entry public.attendances%rowtype;
begin
  if p_at is null or not isfinite(p_at) or day_sp > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Invalid training date' using errcode='22023';
  end if;
  perform 1 from public.profiles where id=p_student and role='student' for update;
  if not found then raise exception 'Student not found' using errcode='P0002'; end if;

  select * into entry from public.attendances
    where student_id=p_student
      and date >= (day_sp::timestamp at time zone 'America/Sao_Paulo')
      and date < ((day_sp+1)::timestamp at time zone 'America/Sao_Paulo')
    order by date, id limit 1;
  if found then
    return to_jsonb(entry) || '{"credited":false}'::jsonb;
  end if;
  if p_preview then return '{"credited":true}'::jsonb; end if;

  insert into public.attendances(student_id,date) values(p_student,p_at) returning * into strict entry;
  update public.profiles set total_classes=total_classes+1, cycle_classes=cycle_classes+1, updated_at=now()
    where id=p_student;
  if not found then raise exception 'No profile increment'; end if;
  return to_jsonb(entry) || '{"credited":true}'::jsonb;
end;
$$;

create function public.record_training(p_student uuid, p_at timestamptz default now())
returns jsonb language sql security invoker set search_path = '' as $$
  select private.credit_training(p_student,p_at,false);
$$;

create function public.decide_check_ins(p_admin uuid,p_ids uuid[],p_status text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  item public.check_ins%rowtype;
  decision public.check_ins%rowtype;
  processed int := 0;
  credits int := 0;
begin
  if not exists(select 1 from public.profiles where id=p_admin and role='admin') then
    raise exception 'Admin required' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('approved','rejected')
    or coalesce(cardinality(p_ids),0) not between 1 and 1000
    or cardinality(p_ids) <> (select count(distinct id) from unnest(p_ids) as ids(id))
  then raise exception 'Invalid batch' using errcode='22023'; end if;
  -- One transaction per confirmed set. Lock in student order across concurrent batches.
  for item in select * from public.check_ins where id=any(p_ids) and status='pending'
      order by student_id,created_at,id for update
  loop
    update public.check_ins set status=p_status,validated_at=now(),validated_by=p_admin
      where id=item.id and status='pending' returning * into strict decision;
    if p_status='approved' then
      if (private.credit_training(item.student_id,item.created_at,false)->>'credited')::boolean then
        credits := credits+1;
      end if;
    end if;
    processed := processed+1;
  end loop;
  return jsonb_build_object('updated',processed,'ignored',cardinality(p_ids)-processed,'credited',credits,
    'decision',case when cardinality(p_ids)=1 and processed=1 then to_jsonb(decision) end);
end;
$$;

create table private.training_imports (
  file_sha256 text primary key check(file_sha256 ~ '^[a-f0-9]{64}$'),
  first_day date not null,
  last_day date not null check (last_day >= first_day),
  confirmed boolean not null,
  credits integer not null,
  unresolved integer not null,
  processed_at timestamptz not null default now()
);
revoke all on private.training_imports from public, anon, authenticated;
grant select,insert,update on private.training_imports to service_role;

-- Input timestamps are local wall time, not UTC. Resolve emails in the transaction.
create function public.import_training(p_hash text,p_start date,p_end date,p_rows jsonb,
  p_apply boolean default false,p_confirm boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  previous private.training_imports%rowtype;
  first_covered date;
  last_covered date;
  row_data record;
  unknown_rows integer[] := '{}';
  credits int := 0;
  existing int := 0;
  repeated int := 0;
  last_student uuid;
  last_day_sp date;
  covered boolean;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_start is null or p_end is null
     or not isfinite(p_start) or not isfinite(p_end) or p_end<p_start
     or p_end > (now() at time zone 'America/Sao_Paulo')::date
     or p_apply is null or p_confirm is null or p_rows is null or jsonb_typeof(p_rows)<>'array'
     or jsonb_array_length(p_rows) not between 1 and 10000
  then raise exception 'Invalid import' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(38412,3);
  select * into previous from private.training_imports where file_sha256=p_hash;
  if found then
    if previous.first_day<>p_start or previous.last_day<>p_end then
      raise exception 'Different period for same file' using errcode='22023';
    end if;
    if previous.confirmed then
      return jsonb_build_object('replay',true,'credited',0,'confirmed',true);
    end if;
  end if;
  select min(first_day), max(last_day) into first_covered,last_covered
    from private.training_imports where confirmed;
  if p_confirm and (p_start>last_covered+1 or p_end<first_covered-1
      or p_end >= (now() at time zone 'America/Sao_Paulo')::date) then
    raise exception 'Coverage gap or day still open' using errcode='22023';
  end if;

  for row_data in
    with students as (
      select lower(trim(email)) email, (array_agg(id))[1] student from public.profiles
        where role='student' group by lower(trim(email)) having count(*)=1
    )
    select s.student,r.line,r.local_time,r.email from
      jsonb_to_recordset(p_rows) as r(line int,email text,local_time timestamp)
      left join students s on s.email=lower(trim(r.email))
      order by s.student,r.local_time,r.line
  loop
    if row_data.line is null or row_data.local_time is null or row_data.local_time::date not between p_start and p_end
       or coalesce(trim(row_data.email),'')='' then
      raise exception 'Invalid row or outside period' using errcode='22023';
    end if;
    if row_data.student is null then
      unknown_rows := array_append(unknown_rows,row_data.line);
    elsif last_student=row_data.student and last_day_sp=row_data.local_time::date then
      repeated := repeated+1;
    else
      last_student := row_data.student;
      last_day_sp := row_data.local_time::date;
      if (private.credit_training(last_student,row_data.local_time at time zone 'America/Sao_Paulo',
                                  not p_apply)->>'credited')::boolean then
        credits := credits+1;
      else
        existing := existing+1;
      end if;
    end if;
  end loop;
  covered := p_confirm and cardinality(unknown_rows)=0;
  if p_apply then
    insert into private.training_imports as history(file_sha256,first_day,last_day,confirmed,credits,unresolved)
      values(p_hash,p_start,p_end,covered,credits,cardinality(unknown_rows))
      on conflict (file_sha256) do update set credits=history.credits+excluded.credits,
        confirmed=excluded.confirmed,unresolved=excluded.unresolved,processed_at=now();
  end if;
  return jsonb_build_object('preview',not p_apply,'replay',previous.file_sha256 is not null,
    'credited',credits,'existing',existing,'repeated',repeated,'unresolvedLines',unknown_rows,
    'confirmed',p_apply and covered,'canConfirm',cardinality(unknown_rows)=0);
end;
$$;

-- Aggregate before the REST row limit; missing history stays distinct from absence.
create function public.training_summary() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with latest as (
    select student_id, max(date) as last_at from public.attendances group by student_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'full_name',p.full_name,'belt',p.belt,'degree',p.degree,
    'lastAttendanceDate',l.last_at,
    'daysSinceLastAttendance',(now() at time zone 'America/Sao_Paulo')::date
                           - (l.last_at at time zone 'America/Sao_Paulo')::date
  )), '[]'::jsonb)
  from public.profiles p left join latest l on l.student_id=p.id where p.role='student';
$$;

revoke all on function public.training_summary() from public, anon, authenticated;
grant execute on function public.training_summary() to service_role;

revoke all on function private.credit_training(uuid,timestamptz,boolean),
  public.record_training(uuid,timestamptz),public.decide_check_ins(uuid,uuid[],text),
  public.import_training(text,date,date,jsonb,boolean,boolean) from public, anon, authenticated;
grant execute on function private.credit_training(uuid,timestamptz,boolean),
  public.record_training(uuid,timestamptz),public.decide_check_ins(uuid,uuid[],text),
  public.import_training(text,date,date,jsonb,boolean,boolean) to service_role;
commit;
