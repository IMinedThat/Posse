-- A bot can write an email before any mailbox is connected. New emails are kept
-- the same way for every mailbox, because the one they go out from can change.
ALTER TABLE drafts ALTER COLUMN account DROP NOT NULL;
UPDATE drafts SET action='EMAIL',args=jsonb_build_object(
 'to',coalesce(args->'recipient_email',args->'to'),
 'subject',args->'subject',
 'body',args->'body')
WHERE action IN ('GMAIL_SEND_EMAIL','OUTLOOK_SEND_EMAIL');
