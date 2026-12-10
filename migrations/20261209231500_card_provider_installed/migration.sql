-- The card provider row used to be seeded as "not installed" when no Stripe key was set at
-- setup time, which kept cards off after the key was added. Whether cards work now follows
-- the key; "isInstalled" is only the owner's own off switch, and starts on.
UPDATE "PaymentProvider" SET "isInstalled" = true WHERE "code" = 'pp_stripe' AND "isInstalled" = false;
