-- Round 55: web-managed connection settings (LINE Login, LINE Messaging, Brevo, SMTP).
-- Widens one check only. Values are sealed with the existing INTEGRATION_VAULT_KEY (AES-256-GCM) by the server;
-- the table stays service-role only (RLS on, no anon/authenticated grants). Safe to run again; no data is changed.
alter table integration_settings drop constraint if exists integration_settings_key_check;
alter table integration_settings add constraint integration_settings_key_check check (key in (
  'ai', 'line', 'jobs',
  'conn.line_login', 'conn.line_messaging', 'conn.brevo', 'conn.smtp',
  'conn.line_login.previous', 'conn.line_messaging.previous', 'conn.brevo.previous', 'conn.smtp.previous'
));
