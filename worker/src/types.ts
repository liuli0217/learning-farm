export interface D1Result<T = Record<string, unknown>> {
  success: boolean;
  results?: T[];
  meta?: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(sql: string): Promise<D1Result>;
}

export interface Env {
  DB: D1Database;
  AUTH_SECRET: string;
  APP_ORIGIN?: string;
  WAZOBIA_API_KEY?: string;
  mailSender?: MailSender;
}

export interface EmailMessage {
  to: string;
  from: string;
  subject: string;
  textBody: string;
}

export type MailSender = (message: EmailMessage) => Promise<void>;

export interface UserRow {
  id: string;
  email: string;
  email_verified?: number;
  verified_at?: number | null;
  verification_method?: string | null;
  role: string;
  consent_version: string;
  consent_timestamp: number;
}

export interface ProfileRow {
  id: string;
  owner_user_id: string;
  display_name: string;
  avatar: string;
  grade: number;
  daily_limit_minutes: number;
  timezone: string;
  current_subject: string;
  settings_json: string;
  day_offset: number;
  first_day: string;
  seen_intro: number;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface FarmRow {
  id: string;
  profile_id: string;
  subject: string;
  data_json: string;
  level: number;
  total_harvested: number;
}

export interface PlantRow {
  id: string;
  farm_id: string;
  knowledge_id: string;
  plot_index: number;
  crop_stage: number;
  has_bug: number;
  greenhouse_used: number;
  planted_day: number;
}

export interface CardRow {
  profile_id: string;
  knowledge_id: string;
  interval_days: number;
  ease: number;
  reps: number;
  due: string;
  last_quality: string | null;
}

export interface ReviewRow {
  id: string;
  profile_id: string;
  subject: string;
  knowledge_id: string;
  day: number;
  right: number;
  quality: string | null;
  created_at: number;
}

export interface ComprehensiveRow {
  profile_id: string;
  passed: number;
  best_score: number;
  questions: number;
  parent_confirmed: number;
  unlocked_at: number | null;
  condition_snapshot: string | null;
  points: number;
  decorations_json: string;
  badges_json: string;
  updated_at: number;
}

export interface ProjectRow {
  profile_id: string;
  project_id: string;
  status: string;
  best_score: number;
  questions: number;
  completed_at: number | null;
}

export interface ActionReceiptRow {
  profile_id: string;
  action_id: string;
  action_type: string;
  result_json: string;
  revision: number;
  created_at: number;
}
