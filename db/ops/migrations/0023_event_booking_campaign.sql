-- OpenTable campaign tracking name for an event or pop-up kitchen, e.g.
-- "chezpickle" (&ot_campaign=chezpickle), or NULL / '' to use the default
-- derived from its slug. Only adapters/d1-events.js knows this column. Additive.

ALTER TABLE events ADD COLUMN booking_campaign TEXT;
