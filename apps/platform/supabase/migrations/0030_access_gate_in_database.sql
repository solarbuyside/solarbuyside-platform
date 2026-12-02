-- Segurança (achados do scan de 2026-12-01). Leva o portão de acesso e o 2FA
-- para o banco, para que valham em TODO caminho — páginas, server actions,
-- route handlers e a REST do Supabase chamada direto com o JWT — e não só no
-- layout do Next.

-- ---------------------------------------------------------------------------
-- 1) Papéis só por id (nada de papel derivado de e-mail). Semeia a equipe
--    atual, que até aqui vinha do mapa de e-mails do código.
-- ---------------------------------------------------------------------------
insert into public.user_roles (user_id, role)
values
  ('75028a2e-22fd-470c-984b-daf1b5ea5a2a', 'admin'),  -- Francis (dono)
  ('aa7a61df-92c6-4c74-bb70-675c91e9cd10', 'writer')  -- desenvolvedor (conta protegida)
on conflict (user_id) do update set role = excluded.role, updated_at = now()
where public.user_roles.role = 'user';

-- ---------------------------------------------------------------------------
-- 2) 2FA amarrado à SESSÃO do Supabase (claim session_id do JWT). A linha é
--    gravada pelo servidor (service role) quando o código é verificado ou
--    quando a senha é criada a partir do link do e-mail. Sem policies: o
--    cliente não lê nem grava.
-- ---------------------------------------------------------------------------
create table if not exists public.session_2fa (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  verified_at timestamptz not null default now()
);
create index if not exists session_2fa_user_idx on public.session_2fa (user_id);
alter table public.session_2fa enable row level security;

-- ---------------------------------------------------------------------------
-- 3) Status de acesso do usuário do JWT atual. Ordem:
--    anon → blocked → (equipe = ok) → no_access → expired → needs_2fa →
--    needs_password → ok
-- ---------------------------------------------------------------------------
create or replace function public.app_access_status()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  prof public.profiles%rowtype;
  stored_role text;
  is_protected boolean;
  has_profile boolean;
begin
  if uid is null then
    return 'anon';
  end if;

  is_protected := uid = 'aa7a61df-92c6-4c74-bb70-675c91e9cd10'::uuid;

  select * into prof from public.profiles where id = uid;
  has_profile := found;
  if has_profile and prof.blocked_at is not null and not is_protected then
    return 'blocked';
  end if;

  select role into stored_role from public.user_roles where user_id = uid;
  if is_protected or stored_role in ('admin', 'writer') then
    return 'ok';
  end if;

  if not has_profile or prof.access_source is null then
    return 'no_access';
  end if;
  if prof.access_expires_at is not null and prof.access_expires_at < now() then
    return 'expired';
  end if;

  begin
    sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  exception when others then
    sid := null;
  end;
  if sid is null or not exists (
    select 1 from public.session_2fa s where s.session_id = sid and s.user_id = uid
  ) then
    return 'needs_2fa';
  end if;

  if prof.password_set_at is null then
    return 'needs_password';
  end if;

  return 'ok';
end;
$$;

create or replace function public.has_app_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.app_access_status() = 'ok';
$$;

revoke all on function public.app_access_status() from public, anon;
revoke all on function public.has_app_access() from public, anon;
grant execute on function public.app_access_status() to authenticated, service_role;
grant execute on function public.has_app_access() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) RLS dos dados do comprador exige acesso liberado + 2FA. As tabelas
--    filhas (competitors, score_entries, …) checam a dona via EXISTS em
--    comparisons, que já passa por esta policy.
-- ---------------------------------------------------------------------------
drop policy if exists comparisons_owner_all on public.comparisons;
create policy comparisons_owner_all on public.comparisons
  for all
  using ((select auth.uid()) = owner_id and (select public.has_app_access()))
  with check ((select auth.uid()) = owner_id and (select public.has_app_access()));

drop policy if exists contract_reviews_owner_all on public.contract_reviews;
create policy contract_reviews_owner_all on public.contract_reviews
  for all
  using ((select auth.uid()) = owner_id and (select public.has_app_access()))
  with check ((select auth.uid()) = owner_id and (select public.has_app_access()));

drop policy if exists course_progress_owner_all on public.course_progress;
create policy course_progress_owner_all on public.course_progress
  for all
  using ((select auth.uid()) = user_id and (select public.has_app_access()))
  with check ((select auth.uid()) = user_id and (select public.has_app_access()));

drop policy if exists saved_companies_owner_all on public.saved_companies;
create policy saved_companies_owner_all on public.saved_companies
  for all
  using ((select auth.uid()) = owner_id and (select public.has_app_access()))
  with check ((select auth.uid()) = owner_id and (select public.has_app_access()));

-- ---------------------------------------------------------------------------
-- 5) Histórico de auditoria: o dono lê e acrescenta, mas não edita nem apaga.
-- ---------------------------------------------------------------------------
drop policy if exists events_owner_all on public.comparison_events;
drop policy if exists events_owner_select on public.comparison_events;
drop policy if exists events_owner_insert on public.comparison_events;
create policy events_owner_select on public.comparison_events
  for select
  using (exists (
    select 1 from public.comparisons c
    where c.id = comparison_events.comparison_id and c.owner_id = (select auth.uid())
  ));
create policy events_owner_insert on public.comparison_events
  for insert
  with check (exists (
    select 1 from public.comparisons c
    where c.id = comparison_events.comparison_id and c.owner_id = (select auth.uid())
  ));

-- ---------------------------------------------------------------------------
-- 6) Rascunhos da LP não são públicos: anon/authenticated só leem as colunas
--    publicadas. O /admin lê rascunhos com a service role.
-- ---------------------------------------------------------------------------
revoke select on table public.landing_sections from anon, authenticated;
grant select (section_id, name, texts, images, updated_at) on table public.landing_sections to anon, authenticated;
revoke select on table public.landing_globals from anon, authenticated;
grant select (key, value) on table public.landing_globals to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7) Limite de envio/uso genérico (e-mails do 1º acesso, 2FA, reset, LP).
--    Só a service role chama.
-- ---------------------------------------------------------------------------
create table if not exists public.rate_limit_hits (
  id bigint generated always as identity primary key,
  key text not null,
  at timestamptz not null default now()
);
create index if not exists rate_limit_hits_key_at_idx on public.rate_limit_hits (key, at);
alter table public.rate_limit_hits enable row level security;

-- true = pode (e registra o uso); false = estourou o limite da janela.
create or replace function public.rate_limit_take(p_key text, p_window interval, p_max int)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  used int;
begin
  perform pg_advisory_xact_lock(hashtext(p_key));
  delete from public.rate_limit_hits where key = p_key and at < now() - p_window;
  select count(*) into used from public.rate_limit_hits where key = p_key and at >= now() - p_window;
  if used >= p_max then
    return false;
  end if;
  insert into public.rate_limit_hits (key) values (p_key);
  -- faxina eventual de chaves antigas
  if random() < 0.01 then
    delete from public.rate_limit_hits where at < now() - interval '2 days';
  end if;
  return true;
end;
$$;
revoke all on function public.rate_limit_take(text, interval, int) from public, anon, authenticated;
grant execute on function public.rate_limit_take(text, interval, int) to service_role;

-- ---------------------------------------------------------------------------
-- 8) Verificação do código 2FA atômica: a tentativa é contada ANTES de
--    comparar, numa única instrução, então requisições concorrentes não furam
--    o limite de 5.
-- ---------------------------------------------------------------------------
create or replace function public.consume_login_code(p_user uuid, p_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  stored text;
begin
  update public.login_2fa_codes
     set attempts = attempts + 1
   where user_id = p_user and expires_at > now() and attempts < 5
  returning code_hash into stored;
  if not found then
    return false;
  end if;
  if stored = p_hash then
    delete from public.login_2fa_codes where user_id = p_user;
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.consume_login_code(uuid, text) from public, anon, authenticated;
grant execute on function public.consume_login_code(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9) Eventos anônimos da LP: teto por sessão e teto global por minuto, para
--    não forjar métricas em massa nem encher o banco.
-- ---------------------------------------------------------------------------
create or replace function public.landing_events_throttle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.landing_events
       where session_id = new.session_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'rate limit' using errcode = 'P0001';
  end if;
  if (select count(*) from public.landing_events
       where created_at > now() - interval '1 minute') >= 3000 then
    raise exception 'rate limit' using errcode = 'P0001';
  end if;
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists landing_events_throttle on public.landing_events;
create trigger landing_events_throttle
  before insert on public.landing_events
  for each row execute function public.landing_events_throttle();

-- ---------------------------------------------------------------------------
-- 10) Leads da LP: teto de tamanho em nome/sobrenome/e-mail.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'ebook_leads' and column_name = 'nome') then
    update public.ebook_leads set nome = left(nome, 120) where char_length(nome) > 120;
    alter table public.ebook_leads drop constraint if exists ebook_leads_nome_len;
    alter table public.ebook_leads add constraint ebook_leads_nome_len check (nome is null or char_length(nome) <= 120);
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'ebook_leads' and column_name = 'sobrenome') then
    update public.ebook_leads set sobrenome = left(sobrenome, 120) where char_length(sobrenome) > 120;
    alter table public.ebook_leads drop constraint if exists ebook_leads_sobrenome_len;
    alter table public.ebook_leads add constraint ebook_leads_sobrenome_len check (sobrenome is null or char_length(sobrenome) <= 120);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11) Links do fornecedor (/responder/[token]) expiram e podem ser revogados.
-- ---------------------------------------------------------------------------
alter table public.competitors add column if not exists share_token_expires_at timestamptz;
update public.competitors
   set share_token_expires_at = now() + interval '30 days'
 where share_token is not null and share_token_expires_at is null;

-- ---------------------------------------------------------------------------
-- 12) Pedidos Greenn 1:N por conta. Um reembolso só bloqueia a conta se não
--     sobrar nenhum outro pedido pago cobrindo-a — uma compra feita com o
--     e-mail de outra pessoa (e depois estornada) não bloqueia mais a vítima.
-- ---------------------------------------------------------------------------
create table if not exists public.greenn_orders (
  order_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('paid', 'refunded', 'chargedback')),
  updated_at timestamptz not null default now()
);
create index if not exists greenn_orders_user_idx on public.greenn_orders (user_id);
alter table public.greenn_orders enable row level security;

insert into public.greenn_orders (order_id, user_id, status)
select p.greenn_order_id, p.id, case when p.blocked_at is null then 'paid' else 'refunded' end
  from public.profiles p
 where p.greenn_order_id is not null
on conflict (order_id) do nothing;

-- ---------------------------------------------------------------------------
-- 13) Busca de usuário pelo e-mail do AUTH (fonte de verdade), não por
--     profiles.email. Só a service role chama.
-- ---------------------------------------------------------------------------
create or replace function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;

-- ---------------------------------------------------------------------------
-- 14) greenn_events.raw guarda dados pessoais: limpa o que já existe e o
--     app passa a gravar só o payload sem CPF/telefone/endereço/token.
-- ---------------------------------------------------------------------------
update public.greenn_events
   set raw = jsonb_strip_nulls(jsonb_build_object(
         'event', raw -> 'event',
         'currentStatus', raw -> 'currentStatus',
         'sale', jsonb_build_object(
           'id', raw #> '{sale,id}',
           'status', raw #> '{sale,status}',
           'amount', raw #> '{sale,amount}',
           'total', raw #> '{sale,total}',
           'created_at', raw #> '{sale,created_at}'
         )
       ))
 where raw is not null;

-- ---------------------------------------------------------------------------
-- 15) Segredos da LP fora das tabelas públicas. O link do checkout com cupom
--     da promoção sai de landing_sections.texts (leitura pública) e mora aqui;
--     a LP pede o link a um endpoint que confere a janela no relógio do
--     servidor (apps/landing/api/promo/link.js).
-- ---------------------------------------------------------------------------
create table if not exists public.landing_secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.landing_secrets enable row level security;

insert into public.landing_secrets (key, value)
select 'promocao.checkoutUrl', texts ->> 'checkoutUrl'
  from public.landing_sections
 where section_id = 'promocao' and coalesce(texts ->> 'checkoutUrl', '') <> ''
on conflict (key) do update set value = excluded.value, updated_at = now();

-- O /admin edita o rascunho; garante que o link continue nele antes de
-- tirá-lo da coluna publicada.
update public.landing_sections
   set texts_draft = texts
 where section_id = 'promocao' and texts_draft is null;

update public.landing_sections
   set texts = (texts - 'checkoutUrl') || jsonb_build_object('temCheckout', '1')
 where section_id = 'promocao' and coalesce(texts ->> 'checkoutUrl', '') <> '';
