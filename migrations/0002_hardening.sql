PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS student_actions (
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  action_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  result_json TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(profile_id, action_id)
);

CREATE TABLE IF NOT EXISTS family_code_attempts (
  id TEXT PRIMARY KEY,
  client_key TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_actions_profile ON student_actions(profile_id, created_at);
CREATE INDEX IF NOT EXISTS idx_family_code_attempts_client ON family_code_attempts(client_key, attempted_at);
