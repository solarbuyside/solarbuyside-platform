-- Segurança: o usuário só pode gravar os campos de perfil que o app expõe.
--
-- A policy profiles_update_own (RLS) libera UPDATE na própria linha, e o
-- privilégio de tabela deixava o comprador regravar blocked_at,
-- access_expires_at, access_source, greenn_order_id, email e password_set_at
-- pela REST do Supabase, anulando bloqueio, reembolso e expiração.
-- Agora UPDATE do papel `authenticated` vale só por coluna. Gravações de
-- controle de acesso continuam pelo service_role (admin/provisionamento).

revoke update on table public.profiles from authenticated, anon;
grant update (full_name, phone, company_name, onboarded_at) on table public.profiles to authenticated;

-- O portão de acesso agora fecha por padrão (exige access_source). Contas
-- antigas, de antes do provisionamento Greenn, ficam marcadas como legado
-- para não perderem o acesso.
update public.profiles
set access_source = 'legacy'
where access_source is null;
