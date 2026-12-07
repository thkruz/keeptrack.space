import { vi } from 'vitest';

export type WorkerStub = Worker & { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> };

/** A Worker stub whose postMessage/terminate are spies, passed to a thread manager's init() as workerStub. */
export const makeWorkerStub = (): WorkerStub =>
  ({
    postMessage: vi.fn(),
    terminate: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as WorkerStub;

/** Builds a thread manager initialized with a spy worker. */
export const makeThreadManager = <T extends { init(worker?: Worker): void }>(create: () => T): { mgr: T; worker: WorkerStub } => {
  const worker = makeWorkerStub();
  const mgr = create();

  mgr.init(worker);

  return { mgr, worker };
};

/** The payload of the most recent postMessage call. */
export const lastMsg = (worker: { postMessage: ReturnType<typeof vi.fn> }): Record<string, unknown> => worker.postMessage.mock.calls.at(-1)![0] as Record<string, unknown>;
