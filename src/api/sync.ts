import { ApiClientError, apiClient } from './client';
import type { FarmStore } from '../systems/FarmStore';
import type { StudentAction } from '../../shared/contracts.ts';
import type { SaveData } from '../systems/types';

export interface ActionSyncHandle {
  flush(): Promise<void>;
  stop(): void;
  enqueue(action: StudentAction): void;
}

/**
 * Mirrors every store mutation to an idempotent Worker action. Calls are serialised so the
 * revision chain is deterministic; a timeout can safely retry with the same action id.
 */
export function startActionSync(
  store: FarmStore,
  initialRevision: number,
  onRevision: (revision: number) => void,
  onConflict: (message: string) => void,
  onOffline: (message: string) => void,
): ActionSyncHandle {
  let revision = initialRevision;
  let stopped = false;
  const queue: StudentAction[] = [];
  let running = false;

  const drain = async () => {
    if (running || stopped) return;
    running = true;
    try {
      while (!stopped && queue.length) {
        const action = queue[0];
        try {
          const result = await apiClient.submitAction(action, revision);
          revision = result.revision;
          onRevision(revision);
          queue.shift();
          if (!queue.length && result.state) store.replaceFromRemote(result.state);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 409) {
            stopped = true;
            queue.length = 0;
            const body = error.body as { state?: SaveData } | null;
            if (body?.state) store.replaceFromRemote(body.state);
            onConflict(error.message);
          } else {
            stopped = true;
            queue.length = 0;
            const reason = error instanceof ApiClientError ? `HTTP ${error.status}：${error.message}` : '网络连接中断';
            onOffline(`同步失败（${reason}），本次操作可能没有保存。恢复网络后请刷新云端存档。`);
          }
          return;
        }
      }
    } finally {
      running = false;
    }
  };

  const enqueue = (action: StudentAction) => {
    if (stopped) return;
    queue.push(action);
    void drain();
  };

  store.actionSink = enqueue;
  return {
    enqueue,
    async flush() {
      while (running || queue.length) await new Promise((resolve) => window.setTimeout(resolve, 20));
    },
    stop() {
      stopped = true;
      queue.length = 0;
      if (store.actionSink === enqueue) store.actionSink = null;
    },
  };
}
