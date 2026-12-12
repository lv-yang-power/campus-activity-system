-- Existing scans remain present; an absence has no arrival time.
ALTER TABLE checkins
  MODIFY checked_in_at DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN attendance_status ENUM('present', 'late', 'absent') NOT NULL DEFAULT 'present',
  ADD COLUMN source ENUM('scan', 'manual') NOT NULL DEFAULT 'scan';
