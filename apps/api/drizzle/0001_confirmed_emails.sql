-- Accounts made before email addresses were confirmed keep working.
UPDATE "user" SET "email_verified" = true WHERE NOT "email_verified";
