-- Candidate after 005. No activation date is installed by this migration.
begin;
create table private.progress_policy (
  singleton boolean primary key default true check(singleton),
  starts_on date not null check(isfinite(starts_on))
);
create table private.training_leaves (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  begins date not null,
  ends date not null check(isfinite(ends) and ends>=begins),
  actor uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
create index training_leaves_student on private.training_leaves(student_id,ends);
create table private.progress_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  student_id uuid not null,
  kind text not null check(kind in ('grade','belt','absence45','absence60','reversal','leave','adjustment')),
  actor uuid,
  event_day date not null,
  anchor_day date,
  previous_belt text not null,
  next_belt text not null,
  previous_degree int not null,
  next_degree int not null,
  previous_cycle int not null,
  next_cycle int not null check(next_cycle>=0),
  reversed_event uuid unique references private.progress_events(id),
  leave_id uuid references private.training_leaves(id),
  internal_note text,
  recorded_at timestamptz not null default clock_timestamp(),
  check(kind<>'reversal' or (reversed_event is not null and length(btrim(internal_note))>0))
);
create index progress_student_seq on private.progress_events(student_id,seq);
create unique index progress_once on private.progress_events(student_id,anchor_day,kind)
  where anchor_day is not null;
revoke all on private.progress_policy,private.training_leaves,private.progress_events from public,anon,authenticated,service_role;
grant select on private.progress_policy to service_role;
grant select,insert on private.progress_events,private.training_leaves to service_role;

create function private.sp_day(at_time timestamptz) returns date language sql stable
set search_path='' as $$ select (at_time at time zone 'America/Sao_Paulo')::date $$;

-- Only closed days continuously covered since activation can cause a loss.
create function private.covered_until(start_day date) returns date language sql stable set search_path='' as $$
  with spans as (
    select unnest(range_agg(daterange(first_day,last_day,'[]'))) as span
    from private.training_imports where confirmed
  )
  select least(upper(span)-1,private.sp_day(now())-1,
    (select min(first_day)-1 from private.training_imports
      where not confirmed and unresolved>0 and last_day>start_day))
  from spans where span @> (start_day+1)
$$;

create function private.needs_review(student uuid) returns boolean language sql stable set search_path='' as $$
  select exists (
    select from private.progress_events e
    where e.student_id=student and e.anchor_day is not null
      and not exists(select from private.progress_events r where r.reversed_event=e.id)
      and (exists(select from public.attendances a where a.student_id=student
            and private.sp_day(a.date)>e.anchor_day and private.sp_day(a.date)<=e.event_day)
        or exists(select from private.training_leaves l where l.student_id=student
            and l.ends>e.anchor_day and l.begins<=e.event_day))
  )
$$;

-- One row lock protects the balance, snapshots and audit record together.
create function public.progress_action(p_actor uuid,p_student uuid,p_command jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  s public.profiles%rowtype;
  ev private.progress_events%rowtype;
  target private.progress_events%rowtype;
  action text := p_command->>'action';
  today date := private.sp_day(now());
  first_day date;
  last_day date;
  belts text[] := array['white','blue','purple','brown','black'];
  required int;
  reason text := btrim(p_command->>'reason');
  increment int := 0;
begin
  if not exists(select from public.profiles where id=p_actor and role='admin') then
    raise exception 'Admin required' using errcode='42501';
  end if;
  select * into s from public.profiles where id=p_student and role='student' for update;
  if not found then raise exception 'Student not found' using errcode='P0002'; end if;
  ev.next_cycle:=s.cycle_classes;
  ev.next_belt:=s.belt;
  ev.next_degree:=s.degree;
  if action='promote' then
    required := (array[40,65,75,85])[array_position(belts,s.belt)];
    if required is null or s.cycle_classes<required or s.degree not between 0 and 4
       or private.needs_review(s.id)
       or s.cycle_classes is distinct from (p_command->>'expected_cycle')::int
       or s.total_classes is distinct from (p_command->>'expected_total')::int
       or s.belt is distinct from p_command->>'expected_belt'
       or s.degree is distinct from (p_command->>'expected_degree')::int then
      raise exception 'Stale or ineligible promotion' using errcode='P0001';
    end if;
    if s.degree=4 then
      ev.kind:='belt';
      ev.next_belt:=belts[array_position(belts,s.belt)+1];
      ev.next_degree:=0;
      ev.next_cycle:=0;
    else
      ev.kind:='grade';
      ev.next_degree:=s.degree+1;
      ev.next_cycle:=s.cycle_classes-required;
    end if;
    if ev.next_belt is distinct from p_command->>'belt' or ev.next_degree is distinct from (p_command->>'degree')::int then
      raise exception 'Invalid rank transition' using errcode='P0001';
    end if;
  elsif action='leave' then
    first_day:=(p_command->>'start')::date;
    last_day:=(p_command->>'end')::date;
    if first_day is null or last_day is null or not isfinite(first_day) or not isfinite(last_day) or last_day<first_day then
      raise exception 'Invalid leave' using errcode='22023';
    end if;
    if exists(select from private.training_leaves where student_id=s.id and begins<=last_day and ends>=first_day) then
      raise exception 'Overlapping leave' using errcode='P0001';
    end if;
    insert into private.training_leaves(student_id,begins,ends,actor) values(s.id,first_day,last_day,p_actor)
      returning id into ev.leave_id;
    ev.kind:='leave';
  elsif action='reverse' then
    if coalesce(length(reason),0) not between 1 and 500 then
      raise exception 'Reason required' using errcode='22023';
    end if;
    select * into target from private.progress_events e where e.student_id=s.id and e.id=(p_command->>'eventId')::uuid
      and e.kind in ('grade','belt','absence45','absence60')
      and not exists(select from private.progress_events r where r.reversed_event=e.id);
    if not found or target.next_belt<>s.belt or target.next_degree<>s.degree
       or exists(select from private.progress_events later where later.student_id=s.id and later.seq>target.seq
         and later.kind in ('grade','belt','absence45','absence60')
         and not exists(select from private.progress_events r where r.reversed_event=later.id)) then
      raise exception 'Missing, reversed or superseded operation' using errcode='P0001';
    end if;
    -- Restore the delta, never replace the current balance with an old snapshot.
    ev.kind:='reversal';
    ev.reversed_event:=target.id;
    ev.next_belt:=target.previous_belt;
    ev.next_degree:=target.previous_degree;
    ev.next_cycle:=s.cycle_classes+(target.previous_cycle-target.next_cycle);
    if ev.next_cycle>s.total_classes then raise exception 'Reconciliation required' using errcode='P0001'; end if;
  elsif action='adjust' then
    increment:=(p_command->>'quantity')::int;
    if increment is null or increment not between 1 and 500 then raise exception 'Invalid adjustment' using errcode='22023'; end if;
    if s.cycle_classes is distinct from (p_command->>'expected_cycle')::int
       or s.total_classes is distinct from (p_command->>'expected_total')::int then
      raise exception 'Stale adjustment' using errcode='P0001';
    end if;
    ev.kind:='adjustment';
    ev.next_cycle:=s.cycle_classes+increment;
  else
    raise exception 'Unknown operation' using errcode='22023';
  end if;
  insert into private.progress_events(student_id,kind,actor,event_day,previous_belt,next_belt,
    previous_degree,next_degree,previous_cycle,next_cycle,reversed_event,leave_id,internal_note)
  values(s.id,ev.kind,p_actor,today,s.belt,ev.next_belt,s.degree,ev.next_degree,s.cycle_classes,
    ev.next_cycle,ev.reversed_event,ev.leave_id,reason) returning id into ev.id;
  if action='adjust' then
    update public.profiles set cycle_classes=ev.next_cycle,total_classes=total_classes+increment,
      updated_at=clock_timestamp() where id=s.id;
  elsif action<>'leave' then
    update public.profiles set belt=ev.next_belt,degree=ev.next_degree,cycle_classes=ev.next_cycle,
      updated_at=clock_timestamp() where id=s.id;
  end if;
  return jsonb_build_object('eventId',ev.id,'kind',ev.kind,'belt',ev.next_belt,'degree',ev.next_degree,
    'cycle_classes',ev.next_cycle,'total_classes',s.total_classes+increment);
end;
$$;
-- A gap ends the day BEFORE a return or the beginning of an approved leave.
-- Credits from later days are already in the profile when the report closes.
create function public.process_absences(p_apply boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  activation date;
  covered date;
  s public.profiles%rowtype;
  gap record;
  milestone int;
  due date;
  later int;
  balance int;
  loss int;
  changes jsonb:='[]';
  review uuid[]:='{}';
begin
  perform pg_advisory_xact_lock(38412,3);
  select starts_on into activation from private.progress_policy;
  covered:=private.covered_until(activation);
  if activation is null or covered is null or covered<activation+45 then
    return jsonb_build_object('changes',changes,'review',review,'coveredThrough',covered,'activation',activation);
  end if;
  for s in select * from public.profiles where role='student' and belt in ('white','blue','purple','brown')
    order by id for update
  loop
    if private.needs_review(s.id) then
      review:=array_append(review,s.id);
      continue;
    end if;
    balance:=s.cycle_classes;
    for gap in
      with days as (
        select distinct private.sp_day(a.date) d from public.attendances a where a.student_id=s.id
      ), anchors as (
        select greatest(d,activation) d from days where d<=covered
        union
        select l.ends from private.training_leaves l where l.student_id=s.id and l.ends between activation and covered
          and exists(select from days where days.d<=l.ends)
      ), spans as (
        select d, lead(d) over(order by d) as next_day from anchors
      )
      select d,least(covered,next_day-1,
        (select min(begins)-1 from private.training_leaves where student_id=s.id and begins>d)) as close_day
      from spans where not exists(select from private.training_leaves where student_id=s.id and begins<=d and ends>d)
      order by d
    loop
      milestone:=case when gap.close_day-gap.d>=60 then 60 when gap.close_day-gap.d>=45 then 45 end;
      if milestone is null or exists(select from private.progress_events e where e.student_id=s.id
        and e.anchor_day=gap.d and (e.kind='absence60' or milestone=45)) then continue; end if;
      due:=gap.d+milestone;
      -- Do not guess how to replay a later graduation or a pending check-in.
      if exists(select from public.check_ins c where c.student_id=s.id and c.status='pending'
           and private.sp_day(c.created_at)>gap.d and private.sp_day(c.created_at)<=due)
        or exists(select from private.progress_events e where e.student_id=s.id and e.kind in ('belt','grade','reversal')
           and e.event_day>due and (e.reversed_event is null or not exists(
             select from private.progress_events original where original.id=e.reversed_event and original.anchor_day=gap.d))) then
        review:=array_append(review,s.id);
        exit;
      end if;
      select count(distinct private.sp_day(a.date)) into later from public.attendances a
        where a.student_id=s.id and private.sp_day(a.date)>due;
      later:=later+coalesce((select sum(e.next_cycle-e.previous_cycle) from private.progress_events e
        where e.student_id=s.id and e.kind='adjustment' and e.event_day>due),0);
      if later>balance then
        review:=array_append(review,s.id);
        exit;
      end if;
      loss:=case when milestone=60 then balance-later else (balance-later)-(balance-later)/2 end;
      changes:=changes||jsonb_build_object('studentId',s.id,'day',due,'milestone',milestone,
        'before',balance,'loss',loss,'after',balance-loss);
      if p_apply then
        insert into private.progress_events(student_id,kind,event_day,anchor_day,previous_belt,next_belt,
          previous_degree,next_degree,previous_cycle,next_cycle)
        values(s.id,'absence'||milestone,due,gap.d,s.belt,s.belt,s.degree,s.degree,balance,balance-loss);
      end if;
      balance:=balance-loss;
    end loop;
    if p_apply and balance<>s.cycle_classes then
      update public.profiles set cycle_classes=balance,updated_at=clock_timestamp() where id=s.id;
    end if;
  end loop;
  return jsonb_build_object('changes',changes,'review',review,'coveredThrough',covered,'activation',activation);
end;
$$;

create function private.progress_details(p_actor uuid,p_student uuid,include_history boolean)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  admin boolean;
  today date:=private.sp_day(now());
  activation date;
  covered date;
  last_training date;
  anchor date;
  paused_until date;
  eligible boolean;
  days int;
  history jsonb;
begin
  select role='admin' into admin from public.profiles where id=p_actor;
  if admin is null or (not admin and p_actor<>p_student) then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  select belt in ('white','blue','purple','brown') into eligible from public.profiles
    where id=p_student and role='student';
  if not found then raise exception 'Student not found' using errcode='P0002'; end if;
  select starts_on into activation from private.progress_policy;
  covered:=private.covered_until(activation);
  select max(private.sp_day(date)) into last_training from public.attendances where student_id=p_student;
  select max(ends) into paused_until from private.training_leaves
    where student_id=p_student and today between begins and ends;
  if eligible and last_training is not null and paused_until is null and activation<=today then
    anchor:=greatest(last_training,activation,(select max(ends) from private.training_leaves
      where student_id=p_student and ends<today));
    days:=today-anchor;
  end if;
  if include_history then
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'day',e.event_day,
    'before',e.previous_cycle,'after',e.next_cycle,'fromBelt',e.previous_belt,'toBelt',e.next_belt,
    'fromDegree',e.previous_degree,'toDegree',e.next_degree,'reverses',e.reversed_event,
    'start',l.begins,'end',l.ends,'recordedAt',e.recorded_at) ||
    case when admin then jsonb_build_object('reason',e.internal_note,'actor',e.actor) else '{}'::jsonb end
    order by e.seq desc),'[]') into history
  from private.progress_events e left join private.training_leaves l on l.id=e.leave_id
  where e.student_id=p_student;
  end if;
  return jsonb_build_object('events',history,'eligible',eligible,
    'penalized',exists(select from private.progress_events e where e.student_id=p_student
      and e.kind in ('absence45','absence60') and not exists(
        select from private.progress_events r where r.reversed_event=e.id)),
    'activation',activation,'lastTraining',last_training,
    'absenceDays',days,'coveredThrough',covered,'pausedUntil',paused_until,
    'awaitingReport',days is not null and (covered is null or covered<today-1),
    'review',private.needs_review(p_student) or exists(select from public.check_ins
      where student_id=p_student and status='pending' and private.sp_day(created_at)>anchor),
    'stage',case when days>=60 then 60 when days>=45 then 45 when days>=40 then 40 when days>=30 then 30 else 0 end);
end;
$$;

create function public.progress_history(p_actor uuid,p_student uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.progress_details(p_actor,p_student,true)
$$;

create function public.progress_overview(p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not exists(select from public.profiles where id=p_actor and role='admin') then
    raise exception 'Admin required' using errcode='42501';
  end if;
  return coalesce((select jsonb_object_agg(s.id,private.progress_details(p_actor,s.id,false)-'events')
    from public.profiles s where s.role='student'),'{}'::jsonb);
end;
$$;
revoke all on function private.progress_details(uuid,uuid,boolean),public.progress_overview(uuid)
  from public,anon,authenticated;
grant execute on function private.progress_details(uuid,uuid,boolean),public.progress_overview(uuid) to service_role;

-- Keep the phase 3 importer contract. Close the report and reconcile in one transaction.
alter function public.import_training(text,date,date,jsonb,boolean,boolean) set schema private;
create function public.import_training(p_hash text,p_start date,p_end date,p_rows jsonb,
  p_apply boolean default false,p_confirm boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  -- Lock in the same order as multi-student check-ins before acquiring a subset.
  if p_apply and p_confirm and exists(select from private.progress_policy) then
    perform pg_advisory_xact_lock(38412,3);
    perform id from public.profiles where role='student' order by id for update;
  end if;
  result:=private.import_training(p_hash,p_start,p_end,p_rows,p_apply,p_confirm);
  if p_apply and p_confirm and (result->>'confirmed')::boolean and (result ? 'canConfirm') then
    result:=result||jsonb_build_object('absences',public.process_absences(true));
  end if;
  return result;
end;
$$;
revoke all on function public.import_training(text,date,date,jsonb,boolean,boolean) from public,anon,authenticated;
grant execute on function public.import_training(text,date,date,jsonb,boolean,boolean) to service_role;

revoke all on function private.sp_day(timestamptz),private.covered_until(date),private.needs_review(uuid),
  public.progress_action(uuid,uuid,jsonb),public.progress_history(uuid,uuid),public.process_absences(boolean)
  from public,anon,authenticated;
grant execute on function private.sp_day(timestamptz),private.covered_until(date),private.needs_review(uuid),
  public.progress_action(uuid,uuid,jsonb),public.progress_history(uuid,uuid),public.process_absences(boolean)
  to service_role;
commit;
