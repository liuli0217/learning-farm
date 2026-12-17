PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "user" (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  name TEXT,
  image TEXT,
  role TEXT NOT NULL DEFAULT 'parent',
  consent_version TEXT NOT NULL,
  consent_timestamp INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  password TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider_id, account_id)
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS student_profiles (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'sprout',
  grade INTEGER NOT NULL DEFAULT 4,
  daily_limit_minutes INTEGER NOT NULL DEFAULT 30,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  current_subject TEXT NOT NULL DEFAULT 'math',
  settings_json TEXT NOT NULL DEFAULT '{"sfxVolume":0.6,"bgmVolume":0.3}',
  day_offset INTEGER NOT NULL DEFAULT 0,
  first_day TEXT NOT NULL,
  seen_intro INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS family_codes (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS student_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subject_farms (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  subject TEXT NOT NULL CHECK (subject IN ('math', 'english', 'science')),
  data_json TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  total_harvested INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(profile_id, subject)
);

CREATE TABLE IF NOT EXISTS plants (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES subject_farms(id) ON DELETE CASCADE,
  knowledge_id TEXT NOT NULL,
  plot_index INTEGER NOT NULL DEFAULT 0,
  crop_stage INTEGER NOT NULL DEFAULT 0,
  has_bug INTEGER NOT NULL DEFAULT 0,
  greenhouse_used INTEGER NOT NULL DEFAULT 0,
  planted_day INTEGER NOT NULL DEFAULT 1,
  UNIQUE(farm_id, knowledge_id)
);

CREATE TABLE IF NOT EXISTS card_states (
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  knowledge_id TEXT NOT NULL,
  interval_days INTEGER NOT NULL DEFAULT 0,
  ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0,
  due TEXT NOT NULL,
  last_quality TEXT,
  PRIMARY KEY(profile_id, knowledge_id)
);

CREATE TABLE IF NOT EXISTS review_events (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  knowledge_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  right INTEGER NOT NULL,
  quality TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS comprehensive_unlocks (
  profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id) ON DELETE CASCADE,
  passed INTEGER NOT NULL DEFAULT 0,
  best_score INTEGER NOT NULL DEFAULT 0,
  questions INTEGER NOT NULL DEFAULT 0,
  parent_confirmed INTEGER NOT NULL DEFAULT 0,
  unlocked_at INTEGER,
  condition_snapshot TEXT,
  points INTEGER NOT NULL DEFAULT 0,
  decorations_json TEXT NOT NULL DEFAULT '[]',
  badges_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_progress (
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available',
  best_score INTEGER NOT NULL DEFAULT 0,
  questions INTEGER NOT NULL DEFAULT 5,
  completed_at INTEGER,
  PRIMARY KEY(profile_id, project_id)
);

CREATE TABLE IF NOT EXISTS daily_usage (
  profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(profile_id, local_date)
);

CREATE TABLE IF NOT EXISTS parent_actions (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  profile_id TEXT REFERENCES student_profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  detail_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_profiles_owner ON student_profiles(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_family_codes_hash ON family_codes(code_hash, expires_at);
CREATE INDEX IF NOT EXISTS idx_student_sessions_profile ON student_sessions(profile_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_subject_farms_profile ON subject_farms(profile_id);
CREATE INDEX IF NOT EXISTS idx_review_events_profile_subject ON review_events(profile_id, subject, created_at);
CREATE INDEX IF NOT EXISTS idx_parent_actions_owner ON parent_actions(owner_user_id, created_at);
