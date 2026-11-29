-- Member three: public registration and roster.
-- The registrations table from 001 already carries the active phone / student number
-- unique keys that release a seat when a registration is cancelled. This migration only
-- adds the access paths used by the roster list (activity + time) and by staff looking a
-- participant up by phone. No column is added or rewritten, so existing rows are kept.
ALTER TABLE registrations
  ADD KEY idx_registrations_activity_time (activity_id, registered_at),
  ADD KEY idx_registrations_phone (phone);
