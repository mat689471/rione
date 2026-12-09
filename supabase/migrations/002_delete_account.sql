-- Cancellazione account richiesta da Google Play: l'utente cancella da sé profilo, posizione, crediti, gruppi.
-- Va eseguito una volta nel SQL Editor di Supabase (progetto missioni). Idempotente.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Non autenticato'; end if;
  delete from auth.users where id = me;            -- cascade: profiles, locations, place_presence, group_members, member_roles, missions, completions
  delete from public.groups g where not exists (select 1 from public.group_members m where m.group_id = g.id);
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
