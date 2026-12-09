-- What Dexera's own writers spent today, per ledger (`budget`, ADR 0022): the scheduled jobs' rows
-- in each database (`dexera`, `dexera-market`) and pictures saved to R2 (`dexera-pictures`). A
-- writer stops for the day at its ledger's budget. One row a ledger and UTC day, about 1,100 a
-- year, so nothing deletes them.
CREATE TABLE write_budget (
  day TEXT NOT NULL,
  database TEXT NOT NULL,
  rows INTEGER NOT NULL,
  PRIMARY KEY (day, database)
) WITHOUT ROWID;
