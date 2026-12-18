-- Synthetic data inside the disposable database created by attendance-db.mjs.
begin;
truncate private.training_imports;
create function pg_temp.fixture(n int, d int, b text default 'white', g int default 0)
returns uuid language plpgsql as $$
declare student uuid:=gen_random_uuid();
begin
  insert into profiles(id,role,email,belt,degree,cycle_classes,total_classes)
    values(student,'student',student||'@example.test',b,g,n,200);
  if d is not null then
    insert into attendances(student_id,date) values(student, date '2025-01-01'+d+time '12:00');
  end if;
  return student;
end $$;
set role service_role;
do $$
declare
  boss uuid:=(select id from profiles where role='admin');
  a uuid:=pg_temp.fixture(75,null,'white',2);
  b uuid:=pg_temp.fixture(65,null,'white',4);
  result jsonb;
  promotion jsonb;
  first_id uuid;
begin
  promotion:='{"action":"promote","expected_belt":"white","expected_degree":2,"expected_total":200,"expected_cycle":75,"belt":"white","degree":3}';
  result:=progress_action(boss,a,promotion);
  assert result->>'cycle_classes'='35' and result->>'degree'='3';
  begin
    perform progress_action(boss,a,promotion);
    raise exception 'duplicate promotion accepted' using errcode='XX000';
  exception when sqlstate 'P0001' then null; end;
  begin
    perform progress_action(boss,b,promotion||'{"expected_degree":4,"expected_cycle":65,"degree":0,"belt":"purple"}');
    raise exception 'skipped belt' using errcode='XX000';
  exception when sqlstate 'P0001' then null; end;
  result:=progress_action(boss,b,promotion||'{"expected_degree":4,"expected_cycle":65,"degree":0,"belt":"blue"}');
  assert result->>'cycle_classes'='0' and result->>'belt'='blue' and result->>'degree'='0';
  first_id:=(result->>'eventId')::uuid;
  perform record_training(b,'2025-01-01 11:00Z');
  result:=progress_action(boss,b,jsonb_build_object('action','reverse','eventId',first_id,'reason','nota privada'));
  assert result->>'cycle_classes'='66' and result->>'total_classes'='201' and result->>'degree'='4' and result->>'belt'='white';
  assert not (progress_history(b,b)->'events'->0 ? 'reason');
  assert progress_history(boss,b)->'events'->0->>'reason'='nota privada';
  begin
    perform progress_history(a,b);
    raise exception 'student saw other history';
  exception when insufficient_privilege then null; end;
  begin
    perform progress_action(a,b,promotion);
    raise exception 'student promoted someone';
  exception when insufficient_privilege then null; end;
  begin
    perform progress_action(boss,b,jsonb_build_object('action','reverse','eventId',first_id,'reason','repeat'));
    raise exception 'reversed twice' using errcode='XX000';
  exception when sqlstate 'P0001' then null; end;
end $$;
reset role;
insert into private.progress_policy(starts_on) values('2025-01-01');
set role service_role;
do $$
declare
  boss uuid:=(select id from profiles where role='admin');
  a uuid:=pg_temp.fixture(33,-100);
  b uuid:=pg_temp.fixture(20,0,'brown');
  c uuid:=pg_temp.fixture(1,0);
  no_train uuid:=pg_temp.fixture(33,null);
  black uuid:=pg_temp.fixture(33,0,'black');
  paused uuid:=pg_temp.fixture(33,0);
  pending uuid:=pg_temp.fixture(33,0);
  ret45 uuid:=pg_temp.fixture(33,0);
  ret60 uuid:=pg_temp.fixture(33,0);
  late uuid:=pg_temp.fixture(33,0);
  rev uuid:=pg_temp.fixture(33,0);
  missed uuid;
  result jsonb;
  penalty uuid;
begin
  perform progress_action(boss,paused,'{"action":"leave","start":"2025-01-05","end":"2025-01-21"}');
  insert into check_ins(id,student_id,created_at) values(gen_random_uuid(),pending,'2025-02-01 12:00Z');
  perform record_training(ret45,'2025-02-15 12:00Z');
  perform record_training(ret60,'2025-03-02 12:00Z');
  assert process_absences(true)->'changes'='[]'::jsonb;
  insert into private.training_imports values(repeat('1',64),'2025-01-01','2025-02-14',true,0,0,now());
  assert process_absences(true)->'changes'='[]'::jsonb;
  update private.training_imports set last_day='2025-02-15';
  result:=process_absences(false);
  assert jsonb_array_length(result->'changes')>0 and (select cycle_classes=33 from profiles where id=a);
  result:=process_absences(true);
  assert (select cycle_classes=16 and total_classes=200 from profiles where id=a);
  assert (select cycle_classes=10 from profiles where id=b);
  assert (select cycle_classes=0 from profiles where id=c);
  assert (select bool_and(cycle_classes=33) from profiles where id in(no_train,black,paused,pending));
  assert (select cycle_classes=34 from profiles where id=ret45);
  assert (select cycle_classes=17 from profiles where id=ret60);
  assert result->'review' ? pending::text;
  assert (progress_overview(boss)->(a::text)->>'penalized')::boolean;
  assert not (progress_overview(boss)->(a::text) ? 'events');
  begin
    perform progress_overview(a);
    raise exception 'student saw overview';
  exception when insufficient_privilege then null; end;
  assert process_absences(true)->'changes'='[]'::jsonb;
  perform record_training(a,'2025-02-20 12:00Z');
  perform record_training(late,'2025-02-14 12:00Z');
  assert (progress_history(boss,late)->>'review')::boolean;
  perform record_training(rev,'2025-02-20 12:00Z');
  select id into penalty from private.progress_events where student_id=rev and kind='absence45';
  perform progress_action(boss,rev,jsonb_build_object('action','reverse','eventId',penalty,'reason','correção'));
  assert (select cycle_classes=34 from profiles where id=rev);
  update private.training_imports set last_day='2025-03-01';
  perform process_absences(true);
  assert (select cycle_classes=10 from profiles where id=b);
  missed:=pg_temp.fixture(33,0);
  update private.training_imports set last_day='2025-03-02';
  perform process_absences(true);
  assert (select cycle_classes=0 from profiles where id=b);
  assert (select cycle_classes=17 from profiles where id=a);
  assert (select cycle_classes=17 from profiles where id=ret60);
  assert (select count(*)=1 and min(kind)='absence60' from private.progress_events where student_id=missed);
  assert (select cycle_classes=33 from profiles where id=paused);
  update private.training_imports set last_day='2025-04-06';
  result:=process_absences(true);
  assert (select cycle_classes=8 from profiles where id=a);
  assert (select cycle_classes=0 from profiles where id=paused);
  assert (select cycle_classes=34 from profiles where id=rev) and result->'review' ? rev::text;
end $$;
rollback;
