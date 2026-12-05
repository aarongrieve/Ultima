-- Staging table for links between Bubble records that are imported in different steps
-- (a user's current membership, an evidence submission's document request).
CREATE TABLE IF NOT EXISTS import_links (
  kind TEXT NOT NULL,
  from_bubble TEXT NOT NULL,
  to_bubble TEXT NOT NULL,
  PRIMARY KEY (kind, from_bubble)
);
