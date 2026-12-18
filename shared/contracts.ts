export type SubjectId = 'math' | 'english' | 'science';

export interface ApiError {
  error: string;
  code?: string;
  details?: Record<string, unknown>;
}

export interface ParentUser {
  id: string;
  email: string;
  consentVersion: string;
  consentTimestamp: number;
}

export interface EmailCodeStartResponse {
  ok: true;
  expiresAt: number;
  retryAfterSeconds: number;
}

export interface TotpSetupResponse {
  challengeId: string;
  secret: string;
  otpauthUri: string;
  recoveryCodes: string[];
  expiresAt: number;
}

export type LoginResponse = { user: ParentUser } | { verificationRequired: true; email: string };

export interface StudentProfile {
  id: string;
  displayName: string;
  avatar: string;
  grade: number;
  dailyLimitMinutes: number;
  timezone: string;
}

export interface ParentProfileCard extends StudentProfile {
  currentSubject: SubjectId;
  levels: Record<SubjectId, number>;
  dueReviews: number;
  harvested: number;
  sevenDayCompletion: number;
  dailySeconds: number;
  readiness: {
    unlocked: boolean;
    ready: boolean;
    path: 'main' | 'alternate' | null;
    missing: string[];
    checkScore: string;
    parentConfirmed: boolean;
  };
}

export interface StudentStateResponse<TState = unknown> {
  profile: StudentProfile;
  state: TState;
  revision: number;
}

export interface StudentSession {
  profile: StudentProfile;
}

export interface FamilyCodeResponse {
  code: string;
  expiresAt: number;
}

export interface FamilyCodeRedeemRequest {
  code: string;
}

export interface FamilyCodeRedeemResponse {
  profiles: Array<Pick<StudentProfile, 'id' | 'displayName' | 'avatar' | 'grade'>>;
  selectionToken: string;
}

export interface ProjectStep {
  subject: SubjectId;
  prompt: string;
  answer: string;
  accepts?: string[];
  tip?: string;
}

export interface ProjectDefinition {
  id: string;
  title: string;
  subtitle: string;
  subjects: SubjectId[];
  passCount: number;
  rewardPoints: number;
  badgeId: string;
  badgeName: string;
  decorId: string;
  steps: ProjectStep[];
}

export interface ProjectProgress {
  status: 'available' | 'completed';
  bestScore: number;
  questions: number;
  completedAt: number | null;
}

export type StudentActionType =
  | 'plant'
  | 'review'
  | 'correct'
  | 'mark-bug'
  | 'harvest'
  | 'buy'
  | 'sleep'
  | 'preserve'
  | 'enter'
  | 'cultivate'
  | 'intro'
  | 'readiness-check'
  | 'project';

export interface StudentAction {
  id: string;
  type: StudentActionType;
  payload: Record<string, unknown>;
}

export interface StudentActionResponse<TState = unknown> {
  result: { ok: boolean; message: string };
  state: TState;
  revision: number;
}
