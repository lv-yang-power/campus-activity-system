-- Member four: configurable check-in window and static / rotating QR modes.
ALTER TABLE activities
  ADD COLUMN checkin_starts_at DATETIME NULL AFTER ends_at,
  ADD COLUMN checkin_ends_at DATETIME NULL AFTER checkin_starts_at,
  ADD COLUMN checkin_mode ENUM('static', 'dynamic') NOT NULL DEFAULT 'static' AFTER checkin_ends_at,
  ADD CONSTRAINT chk_activities_checkin_times
    CHECK (
      checkin_starts_at IS NULL
      OR checkin_ends_at IS NULL
      OR (
        checkin_starts_at < checkin_ends_at
        AND checkin_ends_at <= ends_at
      )
    );

-- Existing activities receive a sensible default window at the event itself.
UPDATE activities
SET checkin_starts_at = starts_at,
    checkin_ends_at = ends_at
WHERE checkin_starts_at IS NULL
   OR checkin_ends_at IS NULL;
