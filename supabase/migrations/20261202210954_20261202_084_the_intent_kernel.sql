/*
  APPLIED to incmgtdfabzesatzbziz on 2026-12-02 as version 20261202210954.
  Standing check after apply: scripts/verify-intent-kernel.sql, 24/24 passed.
  Home: majh-foundry/supabase/migrations/ (this copy is staged here because
  majh-foundry is not reachable from the session that applied it).

  084 — The intent kernel.

  The Reflexive OS, first brick. Every change to business state can now arrive
  as an INTENT: a typed, tenant-scoped, idempotent request that names who
  asked, through which channel, whether a human or an agent asked, and why.
  The platform validates it deterministically, commits it under the caller's
  own authority, and keeps the record forever.

  Why this and not a GraphQL layer or a new CRM:

    * The Grounded Build Analysis found propose -> validate -> commit already
      two-thirds built: VALIDATE exists (RLS + core.has_cap + column grants),
      COMMIT exists (the row lands). PROPOSE did not exist anywhere. Ralph's
      SOUL file requires that every state change he makes goes through
      approval, and there was nowhere for a proposal to live. This is that
      place.
    * A web form, the companion app, a Discord bot, a Twitch extension, Ralph
      and a connector webhook all become the same thing to the database: a
      caller proposing an intent. "Zero-UI" is a consequence, not a project.
    * Committed intents ARE the activity graph (v_activity_graph below):
      principal -[verb]-> subject. The platform can read its own history of
      decisions. That is what "reflexive" means here, made literal.

  What this migration deliberately does NOT do:

    * Move money. No intent type touches core.fin_entries, settlement or
      payouts. booking.advance refuses 'settled'. Money stays with the spine's
      server-side, named-actor routines (081). A 'four_eyes' risk level exists
      so a future money intent can require a second person, but none is
      registered here.
    * Replace anything. Every existing write path keeps working. Intents are
      an additional front door that writes through the same RLS.
    * Use SECURITY DEFINER. Every function is invoker. The caller's own
      memberships decide what a commit can write — so an intent can never do
      something its proposer or approver could not have done by hand.

  Enforcement lives in triggers, not in the functions, so it holds no matter
  who calls what: immutable request columns, legal status transitions only,
  no deletes, agent proposals cannot commit without a recorded human
  decision, and a decision is always stamped with the deciding auth.uid().
*/

-- ---------------------------------------------------------------------------
-- 1. The registry: what can be asked for.
-- ---------------------------------------------------------------------------

create table core.intent_types (
  key               text primary key
                    check (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
  version           integer not null default 1 check (version > 0),
  title             text not null,
  description       text not null,
  required_cap      text not null references core.capabilities(key),
  risk              text not null check (risk in ('auto', 'approve', 'four_eyes')),
  handler           text not null,
  payload_contract  jsonb not null
                    check (jsonb_typeof(payload_contract) = 'object'),
  declared_at       timestamptz not null default now(),
  retired_at        timestamptz,
  retirement_reason text,
  check ((retired_at is null) = (retirement_reason is null))
);

comment on table core.intent_types is
  'The catalogue of things a caller can ask the platform to do. Self-describing: '
  'payload_contract is the closed list of fields, so an agent or bot can discover '
  'what to send without reading code. risk: auto = a human proposal commits at '
  'once; approve = a recorded decision is required; four_eyes = the decider must '
  'not be the proposer. Agent proposals always need a decision, whatever the risk.';

-- ---------------------------------------------------------------------------
-- 2. The log: every request, its decision and its outcome.
-- ---------------------------------------------------------------------------

create table core.intents (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references core.tenants(id) on delete restrict,
  intent_type         text not null references core.intent_types(key),
  type_version        integer not null,
  idempotency_key     text not null
                      check (length(idempotency_key) between 8 and 200),
  payload             jsonb not null check (jsonb_typeof(payload) = 'object'),
  actor_id            uuid not null default auth.uid()
                      references auth.users(id) on delete restrict,
  actor_kind          text not null default 'human'
                      check (actor_kind in ('human', 'agent', 'connector', 'system')),
  agent_name          text,
  channel             text not null default 'web'
                      check (channel in ('web', 'companion', 'ralph', 'discord',
                                         'twitch', 'api', 'webhook', 'kiosk')),
  rationale           text,
  status              text not null default 'proposed'
                      check (status in ('proposed', 'committed', 'rejected',
                                        'failed', 'cancelled')),
  validation          jsonb,
  result              jsonb,
  subject_type        text,
  subject_id          uuid,
  decided_by          uuid references auth.users(id) on delete restrict,
  decided_at          timestamptz,
  decision_note       text,
  error               text,
  data_classification text not null default 'production'
                      check (data_classification in ('production', 'placeholder',
                                                     'test', 'unknown')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  check ((actor_kind = 'agent') = (agent_name is not null)),
  check (actor_kind <> 'agent' or nullif(btrim(rationale), '') is not null),
  check ((decided_by is null) = (decided_at is null))
);

create index intents_tenant_status_idx on core.intents (tenant_id, status, created_at desc);
create index intents_subject_idx       on core.intents (subject_type, subject_id)
  where subject_id is not null;
create index intents_actor_idx         on core.intents (actor_id, created_at desc);

comment on table core.intents is
  'Append-only. The request columns never change after insert; only the '
  'decision and outcome columns move, and only along proposed -> '
  'committed | rejected | failed | cancelled. Committed rows are the activity graph.';

-- ---------------------------------------------------------------------------
-- 3. Payload contracts: closed, typed, deterministic.
-- ---------------------------------------------------------------------------

create or replace function core.intent_value_is(p_value jsonb, p_type text)
returns boolean
language plpgsql
immutable
as $$
begin
  if p_type = 'string' then
    return jsonb_typeof(p_value) = 'string' and btrim(p_value #>> '{}') <> '';
  elsif p_type = 'integer' then
    return jsonb_typeof(p_value) = 'number'
       and (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric);
  elsif p_type = 'boolean' then
    return jsonb_typeof(p_value) = 'boolean';
  elsif p_type = 'uuid' then
    return jsonb_typeof(p_value) = 'string'
       and (p_value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  elsif p_type = 'email' then
    return jsonb_typeof(p_value) = 'string'
       and (p_value #>> '{}') ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  elsif p_type = 'date' then
    if jsonb_typeof(p_value) <> 'string'
       or (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
      return false;
    end if;
    perform (p_value #>> '{}')::date;
    return true;
  elsif p_type = 'time' then
    if jsonb_typeof(p_value) <> 'string'
       or (p_value #>> '{}') !~ '^\d{2}:\d{2}(:\d{2})?$' then
      return false;
    end if;
    perform (p_value #>> '{}')::time;
    return true;
  elsif p_type like 'enum:%' then
    return jsonb_typeof(p_value) = 'string'
       and (p_value #>> '{}') = any (string_to_array(substr(p_type, 6), '|'));
  end if;
  return false;  -- an unknown type in a contract fails closed
exception when others then
  return false;
end
$$;

create or replace function core.intent_contract_problems(p_payload jsonb, p_contract jsonb)
returns text[]
language plpgsql
immutable
as $$
declare
  v_required jsonb := coalesce(p_contract -> 'required', '{}'::jsonb);
  v_all      jsonb := coalesce(p_contract -> 'required', '{}'::jsonb)
                   || coalesce(p_contract -> 'optional', '{}'::jsonb);
  v_problems text[] := array[]::text[];
  r          record;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return array['payload must be a JSON object'];
  end if;

  for r in select key from jsonb_each(p_payload) loop
    if not v_all ? r.key then
      v_problems := v_problems || format('unknown field "%s"', r.key);
    end if;
  end loop;

  for r in select key from jsonb_each(v_required) loop
    if not p_payload ? r.key or p_payload -> r.key = 'null'::jsonb then
      v_problems := v_problems || format('missing required field "%s"', r.key);
    end if;
  end loop;

  for r in select key, value #>> '{}' as t from jsonb_each(v_all) loop
    continue when not p_payload ? r.key or p_payload -> r.key = 'null'::jsonb;
    if not core.intent_value_is(p_payload -> r.key, r.t) then
      v_problems := v_problems || format('field "%s" must be %s', r.key, r.t);
    end if;
  end loop;

  return v_problems;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Guards. These hold whoever calls, including service_role.
-- ---------------------------------------------------------------------------

create or replace function core.intent_types_guard()
returns trigger
language plpgsql
as $$
declare v_proc regprocedure;
begin
  v_proc := to_regprocedure(new.handler);
  if v_proc is null then
    raise exception 'intent type %: handler % does not exist', new.key, new.handler;
  end if;
  if new.handler !~ '\(core\.intents,\s*boolean\)$' then
    raise exception 'intent type %: handler must have signature (core.intents, boolean)', new.key;
  end if;
  if (select p.prosecdef from pg_proc p where p.oid = v_proc) then
    raise exception 'intent type %: handler must be SECURITY INVOKER, so a commit can do only what the caller could', new.key;
  end if;
  if tg_op = 'UPDATE' and old.key <> new.key then
    raise exception 'intent type keys are permanent; retire and declare a new one';
  end if;
  return new;
end
$$;

create trigger intent_types_guard
  before insert or update on core.intent_types
  for each row execute function core.intent_types_guard();

create or replace function core.intents_guard()
returns trigger
language plpgsql
as $$
declare
  v_uid  uuid := auth.uid();
  v_risk text;
begin
  if tg_op = 'DELETE' then
    raise exception 'core.intents is append-only: cancel or reject instead of deleting';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'proposed' or new.decided_by is not null
       or new.result is not null or new.subject_id is not null then
      raise exception 'an intent is born proposed, undecided and without a result';
    end if;
    if v_uid is not null and new.actor_id <> v_uid then
      raise exception 'an intent''s actor is the caller: % cannot propose as %', v_uid, new.actor_id;
    end if;
    select t.version into new.type_version
      from core.intent_types t
     where t.key = new.intent_type and t.retired_at is null;
    if not found then
      raise exception 'intent type % is not declared or is retired', new.intent_type;
    end if;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE: the request is immutable.
  if (new.id, new.tenant_id, new.intent_type, new.type_version, new.idempotency_key,
      new.payload, new.actor_id, new.actor_kind, new.agent_name, new.channel,
      new.rationale, new.created_at, new.data_classification)
     is distinct from
     (old.id, old.tenant_id, old.intent_type, old.type_version, old.idempotency_key,
      old.payload, old.actor_id, old.actor_kind, old.agent_name, old.channel,
      old.rationale, old.created_at, old.data_classification) then
    raise exception 'the request part of an intent is immutable';
  end if;

  if old.status <> 'proposed' then
    raise exception 'intent % is % and final', old.id, old.status;
  end if;

  if new.status = 'proposed' then
    raise exception 'an update must decide the intent';
  end if;

  if new.decided_by is not null and v_uid is not null and new.decided_by <> v_uid then
    raise exception 'a decision is stamped with the decider: % cannot decide as %', v_uid, new.decided_by;
  end if;

  select t.risk into v_risk from core.intent_types t where t.key = old.intent_type;

  if new.status = 'committed' then
    if new.decided_by is null
       and not (v_risk = 'auto' and old.actor_kind = 'human') then
      raise exception 'intent % (%, proposed by %) needs a recorded human decision before it commits',
        old.id, old.intent_type, old.actor_kind;
    end if;
    if v_risk = 'four_eyes' and new.decided_by = old.actor_id then
      raise exception 'intent % is four-eyes: the proposer cannot approve it', old.id;
    end if;
    if new.result is null then
      raise exception 'a committed intent records its result';
    end if;
  elsif new.status = 'rejected' then
    if new.decided_by is null and coalesce(new.validation ->> 'ok', 'true') <> 'false' then
      raise exception 'a rejection is either a recorded decision or a failed validation';
    end if;
  elsif new.status = 'cancelled' then
    if v_uid is not null and v_uid <> old.actor_id then
      raise exception 'only the proposer cancels; anyone else rejects';
    end if;
  elsif new.status = 'failed' then
    if new.error is null and coalesce(new.validation ->> 'ok', 'true') <> 'false' then
      raise exception 'a failed intent records why';
    end if;
  end if;

  new.updated_at := now();
  return new;
end
$$;

create trigger intents_guard
  before insert or update or delete on core.intents
  for each row execute function core.intents_guard();

-- ---------------------------------------------------------------------------
-- 5. RLS. The registry is readable; the log is tenant-scoped.
-- ---------------------------------------------------------------------------

alter table core.intent_types enable row level security;
alter table core.intents      enable row level security;

create policy intent_types_read on core.intent_types
  for select to authenticated using (true);

create policy intents_read on core.intents
  for select to authenticated
  using (actor_id = auth.uid() or core.has_cap(tenant_id, 'read_service'));

create policy intents_propose on core.intents
  for insert to authenticated
  with check (
    actor_id = auth.uid()
    and core.has_cap(tenant_id, (select t.required_cap from core.intent_types t
                                  where t.key = intent_type and t.retired_at is null))
  );

create policy intents_decide on core.intents
  for update to authenticated
  using (
    core.has_cap(tenant_id, (select t.required_cap from core.intent_types t
                              where t.key = intent_type))
    or actor_id = auth.uid()
  )
  with check (
    core.has_cap(tenant_id, (select t.required_cap from core.intent_types t
                              where t.key = intent_type))
    or (actor_id = auth.uid() and status = 'cancelled')
  );

revoke all on core.intent_types, core.intents from public, anon;
grant select on core.intent_types to authenticated, service_role;
grant select, insert, update on core.intents to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. The first two handlers: the booking pipeline, which has a table built
--    for it (core.bookings, 32 columns, has_cap-gated) and zero rows because
--    nothing has ever written to it.
-- ---------------------------------------------------------------------------

create or replace function core.intent_booking_open(p_intent core.intents, p_commit boolean)
returns jsonb
language plpgsql
as $$
declare
  p          jsonb := p_intent.payload;
  v_problems text[] := array[]::text[];
  v_id       uuid;
begin
  if (p ->> 'event_date')::date < current_date then
    v_problems := v_problems || 'event_date is in the past'::text;
  end if;
  if p ? 'guest_count' and (p ->> 'guest_count')::int <= 0 then
    v_problems := v_problems || 'guest_count must be positive'::text;
  end if;
  if p ? 'start_time' and p ? 'end_time'
     and (p ->> 'end_time')::time <= (p ->> 'start_time')::time then
    v_problems := v_problems || 'end_time must be after start_time'::text;
  end if;
  if p ? 'offering_id' and not exists (
       select 1 from core.offerings o
        where o.id = (p ->> 'offering_id')::uuid
          and o.tenant_id = p_intent.tenant_id and o.is_active) then
    v_problems := v_problems || 'offering_id is not an active offering of this tenant'::text;
  end if;

  if not p_commit or cardinality(v_problems) > 0 then
    if p_commit then
      raise exception 'booking.open: %', array_to_string(v_problems, '; ');
    end if;
    return jsonb_build_object('ok', cardinality(v_problems) = 0,
                              'problems', to_jsonb(v_problems));
  end if;

  insert into core.bookings (
    tenant_id, client_name, client_email, client_phone, client_org,
    event_date, start_time, end_time, venue_name, venue_address, guest_count,
    billing_model, status, source, notes, offering_id, currency,
    created_by, data_classification)
  values (
    p_intent.tenant_id,
    p ->> 'client_name', p ->> 'client_email', p ->> 'client_phone', p ->> 'client_org',
    (p ->> 'event_date')::date, (p ->> 'start_time')::time, (p ->> 'end_time')::time,
    p ->> 'venue_name', p ->> 'venue_address', (p ->> 'guest_count')::int,
    coalesce(p ->> 'billing_model', 'flat_fee'), 'enquiry',
    coalesce(p ->> 'source', 'other'), p ->> 'notes', (p ->> 'offering_id')::uuid,
    coalesce(p ->> 'currency',
             (select t.default_currency from core.tenants t where t.id = p_intent.tenant_id),
             'USD'),
    p_intent.actor_id, p_intent.data_classification)
  returning id into v_id;

  return jsonb_build_object('subject_type', 'booking', 'subject_id', v_id,
                            'status', 'enquiry');
end
$$;

create or replace function core.intent_booking_advance(p_intent core.intents, p_commit boolean)
returns jsonb
language plpgsql
as $$
declare
  p          jsonb := p_intent.payload;
  v_booking  uuid  := (p ->> 'booking_id')::uuid;
  v_to       text  := p ->> 'to_status';
  v_from     text;
  v_problems text[] := array[]::text[];
  -- 'settled' is absent on purpose: settling is money, and money is the spine's.
  v_allowed  jsonb := '{"enquiry":["quoted","cancelled","lost"],
                        "quoted":["confirmed","cancelled","lost"],
                        "confirmed":["delivered","cancelled"]}';
begin
  select b.status into v_from
    from core.bookings b
   where b.id = v_booking and b.tenant_id = p_intent.tenant_id
   for update;

  if v_from is null then
    v_problems := v_problems || 'booking_id is not a booking of this tenant you can see'::text;
  elsif not coalesce(v_allowed -> v_from ? v_to, false) then
    v_problems := v_problems || format('a booking cannot move from %s to %s', v_from, v_to);
  end if;
  if v_to = 'lost' and not (p ? 'lost_reason') then
    v_problems := v_problems || 'moving to lost requires lost_reason'::text;
  end if;

  if not p_commit or cardinality(v_problems) > 0 then
    if p_commit then
      raise exception 'booking.advance: %', array_to_string(v_problems, '; ');
    end if;
    return jsonb_build_object('ok', cardinality(v_problems) = 0,
                              'problems', to_jsonb(v_problems), 'from', v_from);
  end if;

  update core.bookings b
     set status      = v_to,
         lost_reason = case when v_to = 'lost' then p ->> 'lost_reason' else b.lost_reason end,
         updated_at  = now()
   where b.id = v_booking and b.tenant_id = p_intent.tenant_id;

  if not found then
    raise exception 'booking.advance: the update reached no row (RLS or a concurrent change)';
  end if;

  return jsonb_build_object('subject_type', 'booking', 'subject_id', v_booking,
                            'from', v_from, 'to', v_to);
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The lifecycle: propose, decide, and the commit they share.
-- ---------------------------------------------------------------------------

create or replace function core.intent_validate(p_intent core.intents)
returns jsonb
language plpgsql
as $$
declare
  v_type     core.intent_types;
  v_problems text[];
  v_domain   jsonb;
begin
  select * into v_type from core.intent_types t where t.key = p_intent.intent_type;
  v_problems := core.intent_contract_problems(p_intent.payload, v_type.payload_contract);
  if cardinality(v_problems) > 0 then
    -- Domain checks assume a well-typed payload; do not run them on a bad one.
    return jsonb_build_object('ok', false, 'problems', to_jsonb(v_problems), 'stage', 'contract');
  end if;
  execute format('select %s($1, false)', (v_type.handler::regprocedure)::oid::regproc)
     into v_domain using p_intent;
  return jsonb_build_object('ok', coalesce((v_domain ->> 'ok')::boolean, false),
                            'problems', coalesce(v_domain -> 'problems', '[]'::jsonb),
                            'stage', 'domain');
end
$$;

create or replace function core.intent_commit(p_intent_id uuid, p_note text default null)
returns core.intents
language plpgsql
as $$
declare
  v_row        core.intents;
  v_type       core.intent_types;
  v_validation jsonb;
  v_result     jsonb;
  v_decider    uuid := auth.uid();
  v_auto       boolean;
begin
  select * into v_row from core.intents where id = p_intent_id for update;
  if not found then
    raise exception 'intent % not found, or not visible to you', p_intent_id;
  end if;
  select * into v_type from core.intent_types where key = v_row.intent_type;

  -- A human's proposal of an auto type commits without a separate decision.
  v_auto := v_type.risk = 'auto' and v_row.actor_kind = 'human' and v_decider = v_row.actor_id
            and p_note is null;

  -- Re-validate at commit: the world may have moved since the proposal.
  v_validation := core.intent_validate(v_row);
  if not (v_validation ->> 'ok')::boolean then
    update core.intents
       set status = 'failed', validation = v_validation,
           error = 'validation failed at commit time',
           decided_by = case when v_auto then null else v_decider end,
           decided_at = case when v_auto then null else now() end,
           decision_note = p_note
     where id = p_intent_id
     returning * into v_row;
    return v_row;
  end if;

  begin
    execute format('select %s($1, true)', (v_type.handler::regprocedure)::oid::regproc)
       into v_result using v_row;
  exception when others then
    -- The savepoint has already undone whatever the handler wrote.
    update core.intents
       set status = 'failed', validation = v_validation, error = sqlerrm,
           decided_by = case when v_auto then null else v_decider end,
           decided_at = case when v_auto then null else now() end,
           decision_note = p_note
     where id = p_intent_id
     returning * into v_row;
    return v_row;
  end;

  update core.intents
     set status        = 'committed',
         validation    = v_validation,
         result        = v_result,
         subject_type  = v_result ->> 'subject_type',
         subject_id    = (v_result ->> 'subject_id')::uuid,
         decided_by    = case when v_auto then null else v_decider end,
         decided_at    = case when v_auto then null else now() end,
         decision_note = p_note
   where id = p_intent_id
   returning * into v_row;
  return v_row;
end
$$;

create or replace function core.propose_intent(
  p_tenant          uuid,
  p_type            text,
  p_payload         jsonb,
  p_idempotency_key text,
  p_actor_kind      text default 'human',
  p_agent_name      text default null,
  p_channel         text default 'web',
  p_rationale       text default null
)
returns core.intents
language plpgsql
as $$
declare
  v_uid        uuid := auth.uid();
  v_type       core.intent_types;
  v_row        core.intents;
  v_draft      core.intents;
  v_validation jsonb;
begin
  if v_uid is null then
    raise exception 'propose_intent needs an authenticated caller';
  end if;

  -- Idempotency: the same request returns the same intent, once and forever.
  select * into v_row from core.intents
   where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_row.intent_type <> p_type or v_row.payload <> p_payload then
      raise exception 'idempotency key % was already used for a different request', p_idempotency_key
        using errcode = '23505';
    end if;
    return v_row;
  end if;

  select * into v_type from core.intent_types
   where key = p_type and retired_at is null;
  if not found then
    raise exception 'intent type % is not declared or is retired', p_type;
  end if;

  if not core.has_cap(p_tenant, v_type.required_cap) then
    raise exception 'you do not hold % in this tenant, so you cannot ask for %',
      v_type.required_cap, p_type
      using errcode = '42501';
  end if;

  -- Validate before inserting, so the proposal is born carrying its verdict.
  v_draft.tenant_id := p_tenant; v_draft.intent_type := p_type; v_draft.payload := p_payload;
  v_draft.actor_id := v_uid; v_draft.actor_kind := p_actor_kind;
  v_draft.data_classification := 'production';
  v_validation := core.intent_validate(v_draft);

  insert into core.intents (tenant_id, intent_type, idempotency_key, payload,
                            actor_id, actor_kind, agent_name, channel, rationale,
                            validation)
  values (p_tenant, p_type, p_idempotency_key, p_payload,
          v_uid, p_actor_kind, p_agent_name, p_channel, p_rationale,
          v_validation)
  returning * into v_row;

  if not (v_validation ->> 'ok')::boolean then
    update core.intents set status = 'rejected',
                            decision_note = 'failed validation on proposal'
     where id = v_row.id returning * into v_row;
    return v_row;
  end if;

  if v_type.risk = 'auto' and p_actor_kind = 'human' then
    return core.intent_commit(v_row.id);
  end if;

  -- Validated, and waiting for a human decision.
  return v_row;
end
$$;

create or replace function core.decide_intent(p_intent_id uuid, p_approve boolean, p_note text default null)
returns core.intents
language plpgsql
as $$
declare
  v_row core.intents;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'decide_intent needs an authenticated caller';
  end if;
  -- Plain read first: FOR UPDATE would also apply the UPDATE policy, and a
  -- reader without the capability deserves "you cannot decide", not "not found".
  select * into v_row from core.intents where id = p_intent_id;
  if not found then
    raise exception 'intent % not found, or not visible to you', p_intent_id;
  end if;
  if v_row.status <> 'proposed' then
    raise exception 'intent % is already %', p_intent_id, v_row.status;
  end if;
  if not core.has_cap(v_row.tenant_id, (select t.required_cap from core.intent_types t
                                         where t.key = v_row.intent_type)) then
    raise exception 'you can see intent % but do not hold the capability to decide it', p_intent_id
      using errcode = '42501';
  end if;

  if not p_approve then
    update core.intents
       set status = 'rejected', decided_by = v_uid, decided_at = now(),
           decision_note = p_note
     where id = p_intent_id returning * into v_row;
    return v_row;
  end if;

  return core.intent_commit(p_intent_id, coalesce(p_note, 'approved'));
end
$$;

create or replace function core.cancel_intent(p_intent_id uuid)
returns core.intents
language sql
as $$
  update core.intents set status = 'cancelled'
   where id = p_intent_id and status = 'proposed' and actor_id = auth.uid()
  returning *
$$;

-- ---------------------------------------------------------------------------
-- 8. Reflexive read models. Invoker views: each reader sees what RLS lets them.
-- ---------------------------------------------------------------------------

create view core.v_intent_queue with (security_invoker = true) as
select i.id, i.tenant_id, i.intent_type, t.title, t.risk, i.actor_id, i.actor_kind,
       i.agent_name, i.channel, i.rationale, i.payload, i.created_at,
       now() - i.created_at as waiting_for
  from core.intents i
  join core.intent_types t on t.key = i.intent_type
 where i.status = 'proposed';

create view core.v_activity_graph with (security_invoker = true) as
select i.tenant_id,
       'principal'::text                  as from_type,
       i.actor_id                         as from_id,
       i.intent_type                      as verb,
       i.subject_type                     as to_type,
       i.subject_id                       as to_id,
       i.actor_kind, i.agent_name, i.channel,
       coalesce(i.decided_at, i.updated_at) as occurred_at,
       i.id                               as intent_id
  from core.intents i
 where i.status = 'committed';

comment on view core.v_activity_graph is
  'Every committed intent as an edge: principal -[intent_type]-> subject. '
  'The platform''s memory of what was done, by whom, through which door.';

revoke all on core.v_intent_queue, core.v_activity_graph from public, anon;
grant select on core.v_intent_queue, core.v_activity_graph to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Public wrappers, same convention as public.sales_on_my_behalf:
--    language sql, invoker, a thin door into core.
-- ---------------------------------------------------------------------------

create or replace function public.intent_catalogue()
returns table (key text, version integer, title text, description text,
               required_cap text, risk text, payload_contract jsonb)
language sql stable
as $$ select key, version, title, description, required_cap, risk, payload_contract
        from core.intent_types where retired_at is null order by key $$;

create or replace function public.propose_intent(
  p_tenant uuid, p_type text, p_payload jsonb, p_idempotency_key text,
  p_actor_kind text default 'human', p_agent_name text default null,
  p_channel text default 'web', p_rationale text default null)
returns jsonb
language sql
as $$ select to_jsonb(core.propose_intent(p_tenant, p_type, p_payload, p_idempotency_key,
                                          p_actor_kind, p_agent_name, p_channel, p_rationale)) $$;

create or replace function public.decide_intent(p_intent_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language sql
as $$ select to_jsonb(core.decide_intent(p_intent_id, p_approve, p_note)) $$;

create or replace function public.cancel_intent(p_intent_id uuid)
returns jsonb
language sql
as $$ select to_jsonb(core.cancel_intent(p_intent_id)) $$;

create or replace function public.intent_queue(p_tenant uuid)
returns setof jsonb
language sql stable
as $$ select to_jsonb(q) from core.v_intent_queue q
       where q.tenant_id = p_tenant order by q.created_at $$;

create or replace function public.intent_validate(p_tenant uuid, p_type text, p_payload jsonb)
returns jsonb
language plpgsql
as $$
declare v_row core.intents; v_contract jsonb;
begin
  -- Dry run: what would happen, with nothing written. For forms, bots and
  -- agents to check a request before they make it.
  select payload_contract into v_contract from core.intent_types
   where key = p_type and retired_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'problems', jsonb_build_array('unknown intent type'));
  end if;
  v_row.tenant_id := p_tenant; v_row.intent_type := p_type; v_row.payload := p_payload;
  v_row.actor_id := auth.uid(); v_row.data_classification := 'production';
  return core.intent_validate(v_row) || jsonb_build_object(
    'authorized', core.has_cap(p_tenant, (select required_cap from core.intent_types where key = p_type)));
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Declare the first two intent types.
-- ---------------------------------------------------------------------------

insert into core.intent_types (key, title, description, required_cap, risk, handler, payload_contract)
values
('booking.open',
 'Open a booking enquiry',
 'Creates a core.bookings row in status enquiry. The front door for every channel '
 'that captures demand: web form, companion app, Ralph, a bot.',
 'manage_bookings', 'auto', 'core.intent_booking_open(core.intents,boolean)',
 '{"required": {"client_name": "string", "event_date": "date"},
   "optional": {"client_email": "email", "client_phone": "string", "client_org": "string",
                "start_time": "time", "end_time": "time", "venue_name": "string",
                "venue_address": "string", "guest_count": "integer",
                "billing_model": "enum:per_drink|flat_fee",
                "source": "enum:website|referral|repeat|instagram|walk_up|other",
                "notes": "string", "offering_id": "uuid", "currency": "string"}}'),
('booking.advance',
 'Move a booking along its pipeline',
 'enquiry -> quoted -> confirmed -> delivered, or to cancelled / lost. Never to '
 'settled: settling is money, which stays with the financial spine.',
 'manage_bookings', 'approve', 'core.intent_booking_advance(core.intents,boolean)',
 '{"required": {"booking_id": "uuid",
                "to_status": "enum:quoted|confirmed|delivered|cancelled|lost"},
   "optional": {"lost_reason": "string", "note": "string"}}');
