import type {
  FamilyCodeRedeemResponse,
  FamilyCodeResponse,
  ParentProfileCard,
  ParentUser,
  StudentAction,
  StudentActionResponse,
  StudentProfile,
  StudentSession,
  StudentStateResponse,
} from '../../../shared/contracts.ts';
import type { SaveData } from '../systems/types';

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const message =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `请求失败 (${response.status})`;
    throw new ApiClientError(message, response.status, parsed);
  }
  return parsed as T;
}

export const apiClient = {
  parentSession: () => api<{ user: ParentUser | null }>('/api/auth/session'),
  register: (email: string, password: string, consentVersion: string) =>
    api<{ user: ParentUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, consentVersion }),
    }),
  login: (email: string, password: string) =>
    api<{ user: ParentUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logoutParent: () => api<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  parentProfiles: () => api<{ profiles: ParentProfileCard[] }>('/api/parent/profiles'),
  createProfile: (displayName: string, avatar: string, grade: number) =>
    api<{ profile: ParentProfileCard }>('/api/parent/profiles', {
      method: 'POST',
      body: JSON.stringify({ displayName, avatar, grade }),
    }),
  updateProfileSettings: (profileId: string, dailyLimitMinutes: number) =>
    api<{ ok: true; dailyLimitMinutes: number }>(`/api/parent/profiles/${encodeURIComponent(profileId)}/settings`, {
      method: 'PUT',
      body: JSON.stringify({ dailyLimitMinutes }),
    }),
  approveComprehensive: (profileId: string) =>
    api<{ ok: true; revision: number }>(`/api/parent/profiles/${encodeURIComponent(profileId)}/approve-comprehensive`, {
      method: 'POST',
    }),
  importLocalState: (profileId: string, state: SaveData) =>
    api<{ ok: true; revision: number; profile: ParentProfileCard | null }>(
      `/api/parent/profiles/${encodeURIComponent(profileId)}/import-local`,
      { method: 'POST', body: JSON.stringify({ state }) },
    ),
  createFamilyCode: () => api<FamilyCodeResponse>('/api/family-code', { method: 'POST' }),

  studentSession: () => api<{ profile: StudentProfile | null }>('/api/student/session'),
  redeemFamilyCode: (code: string) =>
    api<FamilyCodeRedeemResponse>('/api/family-code/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  selectProfile: (selectionToken: string, profileId: string) =>
    api<StudentSession>('/api/family-code/select', {
      method: 'POST',
      body: JSON.stringify({ selectionToken, profileId }),
    }),
  logoutStudent: () => api<{ ok: true }>('/api/student/logout', { method: 'POST' }),
  studentState: () => api<StudentStateResponse<SaveData>>('/api/student/state'),
  submitAction: (action: StudentAction, expectedRevision: number) =>
    api<StudentActionResponse<SaveData>>('/api/student/actions', {
      method: 'POST',
      body: JSON.stringify({ ...action, expectedRevision }),
    }),
  heartbeat: (seconds: number) =>
    api<{ dailySeconds: number; limitSeconds: number }>('/api/student/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ seconds }),
    }),
};
