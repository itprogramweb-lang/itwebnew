-- Complaints carry names, e-mail addresses, phone numbers and accounts of wrongdoing.
-- The website reads, writes and updates them only through server routes (service role), after its own
-- permission check. Direct browser access is limited to the role-based admin policies.
-- The first three policies were added to the live database by hand and are not created by any migration;
-- together they let every signed-in account read and change every complaint.
drop policy if exists "allow_authenticated_select" on complaints;
drop policy if exists "allow_authenticated_update" on complaints;
drop policy if exists "allow_public_insert" on complaints;
-- Direct inserts from the browser key skip the form's validation and rate limit.
drop policy if exists "Public can insert complaints" on complaints;
