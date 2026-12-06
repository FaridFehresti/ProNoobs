ALTER TABLE tournament_panels DROP CONSTRAINT tournament_panels_kind_check;
ALTER TABLE tournament_panels ADD CONSTRAINT tournament_panels_kind_check
  CHECK (kind IN ('registration', 'prizes', 'admin'));
