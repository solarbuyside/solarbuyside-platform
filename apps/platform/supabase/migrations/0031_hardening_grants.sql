-- Endurecimento (avisos do Security Advisor do Supabase, 2026-12-02).
--
-- RLS sem policy já nega tudo, mas privilégio de tabela sobrando para
-- anon/authenticated é uma porta a menos se alguém criar uma policy por
-- engano. Tabelas só do servidor (service role) ficam sem nenhum privilégio
-- para os papéis do cliente.

revoke all on table
  public.greenn_orders,
  public.greenn_events,
  public.landing_secrets,
  public.rate_limit_hits,
  public.session_2fa,
  public.login_2fa_codes,
  public.ebook_leads,
  public.newsletter_subscribers
from anon, authenticated;

-- Papéis: o usuário só LÊ a própria linha (policy user_roles_select_own).
revoke all on table public.user_roles from anon;
revoke insert, update, delete, truncate, references, trigger on table public.user_roles from authenticated;

-- Eventos da LP: anônimo só INSERE (policy + teto no trigger), não lê.
revoke all on table public.landing_events from anon, authenticated;
grant insert on table public.landing_events to anon;

-- Funções de gatilho não são API: ninguém chama por /rest/v1/rpc.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.landing_events_throttle() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- search_path fixo (evita sequestro de função por schema do usuário).
alter function public.set_updated_at() set search_path = '';
