-- Support time-range lookups across the salon audit log.
create index audit_events_occurred_at_idx on salon.audit_events using btree (occurred_at);
