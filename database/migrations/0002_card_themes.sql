-- Align card theme keys with the eight reference themes (MZ-008).
-- Old keys map onto the new set so existing demo data keeps a valid theme.
ALTER TABLE cards DROP CONSTRAINT card_theme_allowed;
UPDATE cards SET theme_key = 'graphite' WHERE theme_key IN ('classic', 'slate');
UPDATE cards SET theme_key = 'plum' WHERE theme_key IN ('lavender');
UPDATE cards SET theme_key = 'coral' WHERE theme_key IN ('sunset');
ALTER TABLE cards ADD CONSTRAINT card_theme_allowed CHECK (theme_key IN
  ('graphite','paper','forest','plum','ocean','midnight','sand','coral'));
ALTER TABLE cards ALTER COLUMN theme_key SET DEFAULT 'graphite';
