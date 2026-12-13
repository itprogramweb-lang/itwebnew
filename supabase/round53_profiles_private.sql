-- Profiles hold e-mail addresses and roles: they are not public content.
-- After this, a signed-in user reads their own row ("Users can read own profile") and a super admin
-- manages all rows ("Super admins can manage profiles"); server routes use the service role.
drop policy if exists "Public can read active profiles" on profiles;
