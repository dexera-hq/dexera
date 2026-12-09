-- Funding history and central bank meetings (ADR 0020, phase three).

-- One tracked perpetual's funding: its summary (`funding::FundingSummary` as JSON), which the
-- overview and the outlook read, and its hourly rates of the last 90 days (`funding::FundingSeries`
-- as JSON, about 25 KB), which only the market's own chart reads. Replaced each time the market is
-- read, about twice a day.
CREATE TABLE intel_funding (
  instrument TEXT PRIMARY KEY,
  computed_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  series TEXT NOT NULL
) WITHOUT ROWID;

-- One schedule page's meetings (`meetings::Meeting`s as a JSON array), by source (`ecb`, `boj`).
-- Replaced only when what the page lists changes.
CREATE TABLE intel_schedules (
  source TEXT PRIMARY KEY,
  updated_at INTEGER NOT NULL,
  detail TEXT NOT NULL
) WITHOUT ROWID;
