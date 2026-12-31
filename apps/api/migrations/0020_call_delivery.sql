-- Only the last attempt for this registration, never a caller, room or payload.
ALTER TABLE call_push ADD COLUMN last_expires INTEGER;
ALTER TABLE call_push ADD COLUMN last_result TEXT;
