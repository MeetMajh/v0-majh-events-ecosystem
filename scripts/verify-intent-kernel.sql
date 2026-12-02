/*
  verify_intent_kernel.sql — standing probe for 084.

  Self-contained and self-rolling-back: run it AFTER 084 is applied (or
  prepend 084 inside the same transaction to rehearse it). It impersonates
  real principals with RLS enforced and ends by raising, so nothing it
  writes survives. The raise message is the report.

  Principals (verified against core.memberships, 2026-12-02):
    e04db1dd  owner of CarBar        -> holds manage_bookings on CarBar
    dbd2f8e1  staff of CarBar        -> read_service, no manage_bookings
    be0f0132  admin of MAJH Events   -> no manage_bookings anywhere
    Tradewinds RB has no members     -> nobody holds anything there
*/

set local role authenticated;

do $verify$
declare
  CB     constant uuid := '7ae8cf09-ac9e-4d27-a976-76448f362c75';
  ME     constant uuid := '7cd61ecc-3eaf-4c41-bdaf-88c96214f89c';
  TW     constant uuid := '890ccfcb-f133-49fc-97c5-d9d1b204668f';
  OWNER  constant uuid := 'e04db1dd-bf0c-4aa0-82b9-e344f3901282';
  STAFF  constant uuid := 'dbd2f8e1-f4ea-4841-87ba-429abfe003f1';
  ADMIN  constant uuid := 'be0f0132-14ed-4777-a4e5-59b13f99e805';
  v_day  constant text := to_char(current_date + 30, 'YYYY-MM-DD');
  passed int := 0; failed int := 0; report text[] := array[]::text[];
  r core.intents; r2 core.intents; n int; n2 int; v jsonb; v_booking uuid; v_state text;

  procedure_ok boolean;
begin
  -- helper pattern: each probe sets procedure_ok and appends to report.

  ------------------------------------------------------------------ registry
  perform set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  select count(*) into n from core.intent_types where retired_at is null;
  procedure_ok := n = 2;
  report := report || format('R1 two intent types declared [%s]', n);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P1 human auto-commit
  select count(*) into n from core.bookings where tenant_id = CB;
  r := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Probe Client', 'event_date', v_day,
                            'guest_count', 40, 'source', 'website'),
         'verify-p1-0001');
  select count(*) into n2 from core.bookings where tenant_id = CB;
  select status into v_state from core.bookings where id = r.subject_id;
  procedure_ok := r.status = 'committed' and r.decided_by is null and n2 = n + 1
                  and v_state = 'enquiry' and r.subject_type = 'booking';
  report := report || format('P1 owner booking.open commits at once, one enquiry row [%s, +%s]', r.status, n2 - n);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;
  v_booking := r.subject_id;

  ------------------------------------------------------------------ P2 idempotent replay
  r2 := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Probe Client', 'event_date', v_day,
                            'guest_count', 40, 'source', 'website'),
         'verify-p1-0001');
  select count(*) into n from core.bookings where tenant_id = CB;
  procedure_ok := r2.id = r.id and n = n2;
  report := report || format('P2 replaying the key returns the same intent, no second booking [same=%s]', r2.id = r.id);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P3 key reuse, different body
  begin
    perform core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Someone Else', 'event_date', v_day), 'verify-p1-0001');
    procedure_ok := false;
  exception when unique_violation then procedure_ok := true;
  end;
  report := report || text 'P3 reusing a key for a different request is refused (23505)';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P4 agent proposal waits
  select count(*) into n from core.bookings where tenant_id = CB;
  r := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Enquiry via Ralph', 'event_date', v_day),
         'verify-p4-0001', 'agent', 'ralph', 'ralph',
         'contact_submissions row asks for a bar at a 40-person event');
  select count(*) into n2 from core.bookings where tenant_id = CB;
  procedure_ok := r.status = 'proposed' and n2 = n and (r.validation ->> 'ok')::boolean;
  report := report || format('P4 agent proposal validates but does not commit [%s, ok=%s]', r.status, r.validation ->> 'ok');
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P5 agent cannot skip the human
  begin
    update core.intents set status = 'committed', result = '{"forged":true}'
     where id = r.id;
    procedure_ok := false;
  exception when raise_exception then procedure_ok := true;
  end;
  report := report || text 'P5 forcing an agent proposal to committed with no decision is refused by the guard';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P6 agent needs a rationale
  begin
    perform core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'X', 'event_date', v_day),
         'verify-p6-0001', 'agent', 'ralph', 'ralph', null);
    procedure_ok := false;
  exception when check_violation then procedure_ok := true;
  end;
  report := report || text 'P6 an agent proposal without a rationale is refused (23514)';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P7 staff cannot decide
  perform set_config('request.jwt.claims', json_build_object('sub', STAFF, 'role', 'authenticated')::text, true);
  begin
    perform core.decide_intent(r.id, true);
    procedure_ok := false;
  exception when insufficient_privilege then procedure_ok := true;
  end;
  report := report || text 'P7 CarBar staff can see the queue but cannot approve (42501)';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P8 owner approves
  perform set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  r2 := core.decide_intent(r.id, true, 'looks right');
  procedure_ok := r2.status = 'committed' and r2.decided_by = OWNER
                  and exists (select 1 from core.bookings b where b.id = r2.subject_id);
  report := report || format('P8 owner approves the agent proposal, booking lands, decision stamped [%s]', r2.status);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P9 bad payload is recorded, not executed
  select count(*) into n from core.bookings where tenant_id = CB;
  r := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Late', 'event_date', '2020-01-01', 'vip', true),
         'verify-p9-0001');
  select count(*) into n2 from core.bookings where tenant_id = CB;
  procedure_ok := r.status = 'rejected' and n2 = n and (r.validation ->> 'ok') = 'false'
                  and r.validation::text like '%unknown field \\"vip\\"%';  -- jsonb text escapes the quotes
  report := report || format('P9 unknown field is rejected and kept as evidence [%s: %s]', r.status, r.validation -> 'problems');
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  r := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Late', 'event_date', '2020-01-01'),
         'verify-p9-0002');
  procedure_ok := r.status = 'rejected' and r.validation::text like '%in the past%';
  report := report || format('P10 a past event date fails the domain check [%s]', r.validation -> 'problems');
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P11-13 who may ask
  perform set_config('request.jwt.claims', json_build_object('sub', STAFF, 'role', 'authenticated')::text, true);
  begin
    perform core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'X', 'event_date', v_day), 'verify-p11-001');
    procedure_ok := false;
  exception when insufficient_privilege then procedure_ok := true;
  end;
  report := report || text 'P11 CarBar staff cannot open bookings (no manage_bookings)';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', ADMIN, 'role', 'authenticated')::text, true);
  begin
    perform core.propose_intent(ME, 'booking.open',
         jsonb_build_object('client_name', 'X', 'event_date', v_day), 'verify-p12-001');
    procedure_ok := false;
  exception when insufficient_privilege then procedure_ok := true;
  end;
  select count(*) into n from core.intents where tenant_id = CB;
  procedure_ok := procedure_ok and n = 0;
  report := report || format('P12 MAJH Events admin cannot ask, and sees 0 CarBar intents [%s]', n);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', OWNER, 'role', 'authenticated')::text, true);
  begin
    perform core.propose_intent(TW, 'booking.open',
         jsonb_build_object('client_name', 'X', 'event_date', v_day), 'verify-p13-001');
    procedure_ok := false;
  exception when insufficient_privilege then procedure_ok := true;
  end;
  report := report || text 'P13 CarBar owner cannot write into Tradewinds RB';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P14 forged actor
  begin
    insert into core.intents (tenant_id, intent_type, idempotency_key, payload, actor_id)
    values (CB, 'booking.open', 'verify-p14-001',
            jsonb_build_object('client_name', 'X', 'event_date', v_day), STAFF);
    procedure_ok := false;
  exception when others then procedure_ok := true;
  end;
  report := report || text 'P14 proposing as someone else is refused';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P15-17 the pipeline
  r := core.propose_intent(CB, 'booking.advance',
         jsonb_build_object('booking_id', v_booking, 'to_status', 'settled'), 'verify-p15-001');
  procedure_ok := r.status = 'rejected';
  report := report || format('P15 advancing to settled is refused: money is the spine''s [%s]', r.validation -> 'problems');
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  r := core.propose_intent(CB, 'booking.advance',
         jsonb_build_object('booking_id', v_booking, 'to_status', 'confirmed'), 'verify-p16-001');
  procedure_ok := r.status = 'rejected' and r.validation::text like '%cannot move from enquiry to confirmed%';
  report := report || format('P16 skipping a stage is refused [%s]', r.validation -> 'problems');
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  r := core.propose_intent(CB, 'booking.advance',
         jsonb_build_object('booking_id', v_booking, 'to_status', 'quoted'), 'verify-p17-001');
  r2 := core.decide_intent(r.id, true);
  select status into v_state from core.bookings where id = v_booking;
  procedure_ok := r.status = 'proposed' and r2.status = 'committed' and v_state = 'quoted';
  report := report || format('P17 advance is approve-risk: waits, then commits on decision [%s -> %s, booking %s]', r.status, r2.status, v_state);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P18 commit-time revalidation
  r := core.propose_intent(CB, 'booking.advance',
         jsonb_build_object('booking_id', v_booking, 'to_status', 'confirmed'),
         'verify-p18-001', 'agent', 'ralph', 'ralph', 'client replied yes by email');
  -- the world moves before anyone approves Ralph's proposal
  r2 := core.propose_intent(CB, 'booking.advance',
         jsonb_build_object('booking_id', v_booking, 'to_status', 'lost', 'lost_reason', 'chose another vendor'),
         'verify-p18-002');
  r2 := core.decide_intent(r2.id, true);
  r := core.decide_intent(r.id, true);
  select status into v_state from core.bookings where id = v_booking;
  procedure_ok := r.status = 'failed' and v_state = 'lost';
  report := report || format('P18 a stale approval fails safely instead of overwriting [%s, booking %s]', r.status, v_state);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P19-20 append-only
  begin
    update core.intents set payload = '{"client_name":"edited"}' where id = r2.id;
    procedure_ok := false;
  exception when raise_exception then procedure_ok := true;
  end;
  report := report || text 'P19 a committed request cannot be edited';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  begin
    delete from core.intents where id = r2.id;
    get diagnostics n = row_count;
    procedure_ok := n = 0;
  exception when others then procedure_ok := true;  -- no DELETE grant, no policy, and a trigger behind both
  end;
  report := report || text 'P20 intents cannot be deleted';
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P21 cancel
  r := core.propose_intent(CB, 'booking.open',
         jsonb_build_object('client_name', 'Maybe', 'event_date', v_day),
         'verify-p21-001', 'agent', 'ralph', 'ralph', 'possible duplicate');
  r := core.cancel_intent(r.id);
  procedure_ok := r.status = 'cancelled';
  report := report || format('P21 the proposer can withdraw a proposal [%s]', r.status);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P22 dry run
  v := public.intent_validate(CB, 'booking.open',
         jsonb_build_object('client_name', 'Dry', 'event_date', v_day));
  select count(*) into n from core.intents where payload ->> 'client_name' = 'Dry';
  procedure_ok := (v ->> 'ok')::boolean and (v ->> 'authorized')::boolean and n = 0;
  report := report || format('P22 dry run answers ok+authorized and writes nothing [%s]', v);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  ------------------------------------------------------------------ P23 the graph remembers
  select count(*) into n from core.v_activity_graph where tenant_id = CB and to_id = v_booking;
  select count(*) into n2 from core.v_activity_graph where tenant_id = CB and actor_kind = 'agent';
  procedure_ok := n = 3 and n2 = 1;
  report := report || format('P23 activity graph: 3 edges into the probe booking, 1 agent-originated edge [%s, %s]', n, n2);
  if procedure_ok then passed := passed + 1; else failed := failed + 1; report := report || text '  ^ FAIL'; end if;

  raise exception E'INTENT KERNEL VERIFY: % passed, % failed (rolled back)\n%',
    passed, failed, array_to_string(report, E'\n');
end
$verify$;
