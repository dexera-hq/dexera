-- One bounded, versioned document per account. Reading a default list creates no row.
-- Quotes never write here. Conditional revisions prevent lost updates across devices.
CREATE TABLE watchlists (
  owner_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0 AND revision <= 2147483647),
  lists TEXT NOT NULL CHECK (json_valid(lists))
);
