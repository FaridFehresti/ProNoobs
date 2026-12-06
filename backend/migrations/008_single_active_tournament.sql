DO $$
BEGIN
  IF (SELECT count(*) FROM tournaments WHERE status IN ('upcoming', 'registration_open', 'in_progress')) > 1 THEN
    RAISE EXCEPTION 'Finish or cancel extra active tournaments before applying migration 008.';
  END IF;
END $$;

CREATE UNIQUE INDEX one_active_tournament ON tournaments ((true))
  WHERE status IN ('upcoming', 'registration_open', 'in_progress');
