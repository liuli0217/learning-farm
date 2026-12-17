import { FarmStore } from '../../src/systems/FarmStore.ts';
import type { Quality, SaveData, Subject } from '../../src/systems/types.ts';
import type { StudentActionType } from '../../shared/contracts.ts';
import type { ActionReceiptRow, Env, ProfileRow } from './types.ts';
import { loadProfileState, saveProfileState } from './state.ts';

const MAX_ACTION_ID = 128;
const ACTION_TYPES = new Set<StudentActionType>([
  'plant', 'review', 'correct', 'mark-bug', 'harvest', 'buy', 'sleep', 'preserve',
  'enter', 'cultivate', 'intro', 'readiness-check', 'project',
]);

export interface ActionInput {
  actionId: string;
  expectedRevision?: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface ActionOutcome {
  ok: boolean;
  status: number;
  result: { ok: boolean; message: string };
  state?: SaveData;
  revision?: number;
  error?: string;
}

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function applyAction(store: FarmStore, type: string, payload: Record<string, unknown>): { ok: boolean; message: string } {
  switch (type) {
    case 'plant':
      return store.plant(number(payload.plotIndex), String(payload.knowledgeId ?? ''));
    case 'review':
      return store.review(number(payload.plotIndex), payload.quality as Quality);
    case 'correct':
      return store.correctBug(number(payload.plotIndex));
    case 'mark-bug':
      return store.markBug(number(payload.plotIndex));
    case 'harvest':
      return store.harvest(number(payload.plotIndex));
    case 'buy':
      return store.buy(String(payload.itemId ?? ''));
    case 'sleep':
      return store.sleep();
    case 'preserve':
      return store.preserve(number(payload.plotIndex));
    case 'enter':
      return store.enter(String(payload.subject) as Subject);
    case 'cultivate':
      return store.cultivate(String(payload.subject) as Subject);
    case 'intro':
      store.markIntro();
      return { ok: true, message: '已记录新手引导。' };
    case 'readiness-check': {
      const outcome = store.submitReadinessCheck(number(payload.right), number(payload.total));
      return { ok: true, message: outcome.message };
    }
    case 'project': {
      if (!store.readiness.unlocked) return { ok: false, message: '综合农场还没有开启。' };
      const outcome = store.submitProject(String(payload.projectId ?? ''), number(payload.right));
      return { ok: true, message: outcome.message };
    }
    default:
      return { ok: false, message: '未知动作。' };
  }
}

export async function performStudentAction(env: Env, profile: ProfileRow, input: ActionInput): Promise<ActionOutcome> {
  if (!input.actionId || input.actionId.length > MAX_ACTION_ID) {
    return { ok: false, status: 400, result: { ok: false, message: '动作编号无效。' }, error: 'invalid action id' };
  }
  if (!ACTION_TYPES.has(input.type as StudentActionType)) {
    return { ok: false, status: 400, result: { ok: false, message: '未知动作。' }, error: 'unknown action' };
  }

  const receipt = await env.DB.prepare('SELECT * FROM student_actions WHERE profile_id = ? AND action_id = ?')
    .bind(profile.id, input.actionId)
    .first<ActionReceiptRow>();
  if (receipt) {
    if (receipt.action_type !== input.type) {
      return { ok: false, status: 409, result: { ok: false, message: '动作编号已被其他操作使用。' }, error: 'action id mismatch' };
    }
    const latest = await loadProfileState(env, profile);
    const saved = JSON.parse(receipt.result_json) as { ok: boolean; message: string };
    return { ok: true, status: 200, result: saved, state: latest.data, revision: latest.profile.revision };
  }

  if (input.expectedRevision != null && input.expectedRevision !== profile.revision) {
    const latest = await loadProfileState(env, profile);
    return {
      ok: false,
      status: 409,
      result: { ok: false, message: '存档已经在另一台设备更新，请刷新后再试。' },
      state: latest.data,
      revision: latest.profile.revision,
      error: 'revision conflict',
    };
  }

  const loaded = await loadProfileState(env, profile);
  const store = new FarmStore(loaded.data);
  const result = applyAction(store, input.type, input.payload);
  if (!result.ok) return { ok: false, status: 409, result, state: loaded.data, revision: profile.revision };

  const revision = profile.revision + 1;
  const receiptStatement = env.DB.prepare(
    'INSERT INTO student_actions (profile_id, action_id, action_type, result_json, revision, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(profile.id, input.actionId, input.type, JSON.stringify(result), revision, Date.now());
  const saved = await saveProfileState(env, profile, store.data, profile.revision, false, [receiptStatement]);
  if (!saved.ok) {
    return { ok: false, status: saved.status, result: { ok: false, message: saved.error ?? '保存失败。' }, state: saved.data, revision: saved.revision, error: saved.error };
  }
  return { ok: true, status: 200, result, state: saved.data, revision: saved.revision };
}
