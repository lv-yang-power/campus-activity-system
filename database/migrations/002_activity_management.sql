-- Soft deletion preserves existing registrations, check-ins and attachments.
ALTER TABLE activities
  ADD COLUMN deleted_at DATETIME NULL,
  ADD KEY idx_activities_deleted_start (deleted_at, starts_at);
